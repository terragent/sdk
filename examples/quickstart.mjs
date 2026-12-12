/**
 * Terragent quick start: check the connection and register your first agent.
 *
 * Before you run it, in the Terragent app (https://terragent.tech/app/):
 *   1. sign in and link your wallet (Wallets);
 *   2. create a project and an API key (Developer) with the scopes
 *      agents:read, agents:write, actions:read, actions:write;
 *   3. copy your wallet id from the code sample under Developer, Get started.
 *
 * Run it in an empty folder, on Node 20 or later:
 *   npm install @terragent/sdk
 *   TERRAGENT_API_KEY=... TERRAGENT_WALLET_ID=... node quickstart.mjs
 *
 * It never asks for a private key or a seed phrase, and it cannot approve or
 * sign anything: that stays with you, in the app and in your wallet.
 */
import { Terragent } from "@terragent/sdk";

const apiKey = process.env.TERRAGENT_API_KEY;
const walletId = process.env.TERRAGENT_WALLET_ID;
if (!apiKey || !walletId) {
  console.error("Set TERRAGENT_API_KEY and TERRAGENT_WALLET_ID first (see the top of this file).");
  process.exit(1);
}

const client = new Terragent({ apiKey });

try {
  // 1. What this deployment supports. A wrong or revoked key fails here.
  const meta = await client.meta();
  const networks = meta.chains.filter((chain) => chain.executable).map((chain) => chain.name);
  console.log(`Connected. Networks you can propose on: ${networks.join(", ")}`);

  // 2. Register the agent once. Keep its id: you need it to propose actions.
  const agent = await client.agents.register({
    name: process.env.TERRAGENT_AGENT_NAME ?? "My first agent",
    description: "Registered by the Terragent quick start",
    walletId,
  });
  console.log(`Agent registered. Its id: ${agent.id}`);

  // 3. What happens next is yours to do, in the app.
  console.log(
    [
      "",
      "Next steps:",
      "  1. In the app, open Agents, choose this agent and confirm a mandate for it",
      "     (the assets, amounts and addresses it may use).",
      "  2. Propose an action from your code: see the Quick start in the README.",
      "  3. Approve it under Approvals and sign it in your own wallet.",
    ].join("\n"),
  );
} catch (error) {
  // Every SDK error says what went wrong in plain words, for example a key
  // without the right scope, or a plan that allows no further agent.
  console.error(`Stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
