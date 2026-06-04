import { SignJWT } from "jose";
import dotenv from "dotenv";
import path from "path";

dotenv.config();

const jwtSecret = process.env.APP_SECRET || "my_super_secret_jwt_key_for_zone01_superapp_2026";

async function main() {
  const token = await new SignJWT({ userId: 1 })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(new TextEncoder().encode(jwtSecret));

  console.log("GENERATED_TOKEN:", token);
}

main().catch(console.error);
