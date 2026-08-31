import { SignJWT } from "jose";

async function main() {
  const secret = new TextEncoder().encode("kjdshf89723hkjdfs897sdfhjksdf897");
  const token = await new SignJWT({ id: 999999, email: "test@test.com", role: "admin" })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("2h")
    .sign(secret);
  
  const res = await fetch("http://localhost:3000/api/trpc/squads.getBoard", {
    headers: {
      "Authorization": `Bearer ${token}`
    }
  });
  
  const text = await res.text();
  console.log("STATUS:", res.status);
  console.log("BODY:", text);
}
main();
