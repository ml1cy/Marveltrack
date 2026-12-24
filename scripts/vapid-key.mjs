// Prints a new VAPID key for push notifications: a P-256 private key as one line of JWK JSON.
// Pipe it straight into the secret so it never lands in a file or your shell history:
//   npm run --silent vapid | cf workers secrets update VAPID_KEY
// Changing the key later signs everyone out of notifications (they turn them on again).
const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
	"sign",
	"verify",
]);
const { kty, crv, d, x, y } = await crypto.subtle.exportKey("jwk", privateKey);
process.stdout.write(JSON.stringify({ kty, crv, d, x, y }));
