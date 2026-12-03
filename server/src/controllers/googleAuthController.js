import { randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { HttpError } from "../utils/httpError.js";
import { rotateSession } from "./authController.js";
import { createGoogleIdentityService } from "../services/googleIdentity.js";
import { googleAuthorizationCodeSchema } from "../validation/schemas.js";

export const googleIdentity = createGoogleIdentityService({
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
  publicAppUrl: env.PUBLIC_APP_URL,
});

function saveSession(req) {
  return new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
}

function matchesState(expected, received) {
  if (typeof expected !== "string" || typeof received !== "string") return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function getOrCreateGoogleUser(identity, UserModel) {
  const bySubject = await UserModel.findOne({ googleSubject: identity.subject }).select("+googleSubject");
  if (bySubject) return bySubject;

  const byEmail = await UserModel.findOne({ emailNormalized: identity.email }).select("+googleSubject");
  if (byEmail) {
    if (!byEmail.emailVerifiedAt) {
      throw new HttpError(409, "This email belongs to an unverified Washday account. Verify it before using Google sign-in.", "GOOGLE_ACCOUNT_NOT_VERIFIED");
    }
    if (byEmail.googleSubject && byEmail.googleSubject !== identity.subject) {
      throw new HttpError(409, "This Washday account is linked to a different Google identity.", "GOOGLE_ACCOUNT_LINK_CONFLICT");
    }
    byEmail.googleSubject = identity.subject;
    await byEmail.save();
    return byEmail;
  }

  const suffix = randomBytes(6).toString("hex");
  const user = new UserModel({
    username: `g${suffix}`,
    usernameNormalized: `g${suffix}`.toLowerCase(),
    email: identity.email,
    emailNormalized: identity.email,
    emailVerifiedAt: new Date(),
    googleSubject: identity.subject,
  });
  try {
    await user.save();
    return user;
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const racedUser = await UserModel.findOne({ $or: [{ googleSubject: identity.subject }, { emailNormalized: identity.email }] }).select("+googleSubject");
    if (racedUser?.googleSubject === identity.subject) return racedUser;
    if (racedUser?.emailVerifiedAt && !racedUser.googleSubject) {
      racedUser.googleSubject = identity.subject;
      await racedUser.save();
      return racedUser;
    }
    throw new HttpError(409, "A Washday account already uses this Google email. Sign in to that account first.", "GOOGLE_ACCOUNT_EXISTS");
  }
}

export function createGoogleAuthController({
  identityService = googleIdentity,
  UserModel = User,
  rotate = rotateSession,
  publicAppUrl = env.PUBLIC_APP_URL,
  now = Date.now,
} = {}) {
  const getLoginLocation = (error) => {
    const location = new URL("/login", publicAppUrl);
    if (error) location.searchParams.set("error", error);
    return location.toString();
  };

  return Object.freeze({
    googleProviderConfig(_req, res) {
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json({ google: identityService.enabled });
    },
    async beginGoogleSignIn(req, res) {
      if (!identityService.enabled) return res.redirect(getLoginLocation("google_unavailable"));
      const state = randomBytes(32).toString("base64url");
      const nonce = randomBytes(32).toString("base64url");
      const authorization = await identityService.authorizationRequest({ state, nonce });
      req.session.googleOAuth = { state, nonce, codeVerifier: authorization.codeVerifier, createdAt: now() };
      await saveSession(req);
      res.redirect(authorization.url);
    },
    async completeGoogleSignIn(req, res) {
      const pending = req.session.googleOAuth;
      delete req.session.googleOAuth;
      try {
        await saveSession(req);
        const pendingAge = pending ? now() - pending.createdAt : Number.NaN;
        if (!identityService.enabled || req.query.error || !pending || !Number.isFinite(pendingAge) || pendingAge < 0 || pendingAge > 10 * 60 * 1000) {
          return res.redirect(getLoginLocation("google_signin_failed"));
        }
        const parsed = googleAuthorizationCodeSchema.safeParse({ code: req.query.code, state: req.query.state });
        if (!parsed.success || !matchesState(pending.state, parsed.data.state)) {
          return res.redirect(getLoginLocation("google_signin_failed"));
        }

        const identity = await identityService.verifyAuthorizationCode(parsed.data.code, pending.nonce, pending.codeVerifier);
        const user = await getOrCreateGoogleUser(identity, UserModel);
        await rotate(req, user._id, "google");
        return res.redirect(new URL("/dashboard", publicAppUrl).toString());
      } catch (error) {
        if (error instanceof HttpError && error.status === 409) return res.redirect(getLoginLocation("google_account_conflict"));
        return res.redirect(getLoginLocation("google_signin_failed"));
      }
    },
  });
}

const googleAuthController = createGoogleAuthController();
export const googleProviderConfig = googleAuthController.googleProviderConfig;
export const beginGoogleSignIn = googleAuthController.beginGoogleSignIn;
export const completeGoogleSignIn = googleAuthController.completeGoogleSignIn;
