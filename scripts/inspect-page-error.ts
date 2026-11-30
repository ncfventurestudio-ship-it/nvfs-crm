import http from "http";

const path = process.argv[2] || "/app/super-admin";
const email = process.argv[3] || "superadmin@nfvs.in";
const password = process.argv[4] || "SuperAdmin#2026!";

const req = http.request(
  "http://localhost:3000/api/auth/login",
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  },
  (res) => {
    const cookies = res.headers["set-cookie"] || [];
    const cookieHeader = cookies.map((c) => c.split(";")[0]).join("; ");

    http.get(
      `http://localhost:3000${path}`,
      {
        headers: { Cookie: cookieHeader },
      },
      (pageRes) => {
        let body = "";
        pageRes.on("data", (d) => (body += d));
        pageRes.on("end", () => {
          console.log(`PATH: ${path} | STATUS: ${pageRes.statusCode}`);
          const matchMsg = body.match(/data-next-error-message="([^"]+)"/);
          const matchStack = body.match(/data-next-error-stack="([^"]+)"/);
          if (matchMsg) {
            console.log("ERROR MESSAGE:", matchMsg[1]);
          }
          if (matchStack) {
            console.log("ERROR STACK:\n", matchStack[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'));
          } else {
            // Find where error or exception is mentioned
            const errorIdx = body.indexOf("Error");
            if (errorIdx !== -1) {
              console.log("ERROR SURROUNDINGS:\n", body.substring(Math.max(0, errorIdx - 100), errorIdx + 600));
            } else {
              console.log("BODY SNIPPET:\n", body.slice(0, 1500));
            }
          }
          process.exit(0);
        });
      }
    );
  }
);

req.write(JSON.stringify({ email, password }));
req.end();
