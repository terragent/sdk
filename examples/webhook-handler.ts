/**
 * Receive a Terragent webhook: verify the signature, then act on the event.
 *
 * `POST` below takes a web-standard Request and returns a Response, which is
 * what Hono, Next.js route handlers, Cloudflare Workers, Deno and Bun hand to
 * a handler. Nothing is trusted before `verifyWebhookSignature` has accepted
 * the raw body.
 *
 * Required:
 *   TERRAGENT_WEBHOOK_SECRET   the endpoint's signing secret (whsec_…), shown
 *                              once when the endpoint is added to the project
 *
 * To try it on Node 22.18 or later, after `pnpm build`:
 *   TERRAGENT_WEBHOOK_SECRET=whsec_… node examples/webhook-handler.ts
 * then add `https://<a public address that reaches port 8788>/` as an endpoint
 * and press "Send test event".
 */
import { createServer } from "node:http";
import { TerragentWebhookSignatureError, verifyWebhookSignature } from "@terragent/sdk";

export async function POST(request: Request): Promise<Response> {
  let event;
  try {
    event = await verifyWebhookSignature({
      payload: await request.text(), // the raw body, exactly as received
      header: request.headers.get("terragent-signature"),
      secret: process.env.TERRAGENT_WEBHOOK_SECRET ?? "",
    });
  } catch (error) {
    if (error instanceof TerragentWebhookSignatureError) {
      return new Response(`invalid signature: ${error.reason}`, { status: 400 });
    }
    throw error;
  }

  if (event.type === "action.status_changed") {
    const { actionId, status, previousStatus, statusReason } = event.data;
    // The event is thin on purpose: read the action with client.actions.get(actionId)
    // when you need more. An event can arrive twice (same event.id) or out of order.
    console.log(
      `${event.id}: action ${actionId} ${previousStatus ?? "(new)"} -> ${status}` +
        (statusReason ? ` (${statusReason})` : ""),
    );
  } else if (event.type === "webhook.test") {
    console.log(`${event.id}: test event for endpoint ${event.data.endpointId}`);
  }
  // Any 2xx within 5 seconds counts as delivered.
  return new Response(null, { status: 204 });
}

/** A small Node server around the handler, for trying it out. */
function serve(port: number): void {
  createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === "string") headers.set(name, value);
      }
      const request = new Request(`http://localhost:${port}${incoming.url ?? "/"}`, {
        method: "POST",
        headers,
        // The bytes as they arrived: never a parsed and re-serialised body.
        body: Buffer.concat(chunks),
      });
      POST(request).then(
        async (response) => {
          outgoing.writeHead(response.status);
          outgoing.end(await response.text());
        },
        () => {
          outgoing.writeHead(500);
          outgoing.end();
        },
      );
    });
  }).listen(port, () => console.log(`Listening for Terragent webhooks on port ${port}`));
}

if (process.argv[1]?.endsWith("webhook-handler.ts")) serve(8788);
