import "dotenv/config";

const jwtAccessSecret = process.env.JWT_ACCESS_SECRET ?? "";

if (jwtAccessSecret.length < 32) {
  throw new Error("JWT_ACCESS_SECRET must be set to a random value of at least 32 characters.");
}

export const env = {
  apiPort: Number(process.env.API_PORT ?? 4000),
  appOrigin: process.env.APP_ORIGIN ?? "http://localhost:3000",
  jwtAccessSecret,
  nodeEnv: process.env.NODE_ENV ?? "development",
  redisUrl: process.env.REDIS_URL || undefined,
};
