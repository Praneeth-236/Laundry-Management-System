import { env } from "../config/env.js";
import { createGeminiVisionService } from "./geminiVision.js";

export const geminiVision = createGeminiVisionService({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL });
