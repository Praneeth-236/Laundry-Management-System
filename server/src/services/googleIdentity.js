import { OAuth2Client } from "google-auth-library";

export function createGoogleIdentityService({ clientId, clientSecret, publicAppUrl, client = null }) {
  const enabled = Boolean(clientId && clientSecret);
  const oauthClient = enabled ? client ?? new OAuth2Client(clientId, clientSecret) : null;
  const redirectUri = enabled ? new URL("/api/auth/google/callback", publicAppUrl).toString() : null;

  return Object.freeze({
    enabled,
    async authorizationRequest({ state, nonce }) {
      if (!enabled) throw new Error("Google sign-in is not configured.");
      const { codeVerifier, codeChallenge } = await oauthClient.generateCodeVerifierAsync();
      const url = oauthClient.generateAuthUrl({
        access_type: "online",
        include_granted_scopes: false,
        code_challenge_method: "S256",
        code_challenge: codeChallenge,
        response_type: "code",
        redirect_uri: redirectUri,
        scope: ["openid", "email", "profile"],
        state,
        nonce,
      });
      return { url, codeVerifier };
    },
    async verifyAuthorizationCode(code, nonce, codeVerifier) {
      if (!enabled) throw new Error("Google sign-in is not configured.");
      const { tokens } = await oauthClient.getToken({ code, codeVerifier, redirect_uri: redirectUri });
      if (!tokens.id_token) throw new Error("Google did not return an ID token.");
      const ticket = await oauthClient.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email || payload.email_verified !== true || payload.nonce !== nonce) {
        throw new Error("Google identity claims did not pass validation.");
      }
      return { subject: payload.sub, email: payload.email.trim().toLowerCase() };
    },
  });
}
