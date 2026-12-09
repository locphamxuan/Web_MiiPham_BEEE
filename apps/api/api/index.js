// Vercel Node function: delegates every request to the compiled NestJS app (see vercel.json rewrites).
export { default } from '../dist/serverless.js';
