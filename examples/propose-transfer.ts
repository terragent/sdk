/**
 * Propose a transfer with the Terragent SDK.
 *
 * Every identifier comes from the environment; nothing here is a real id or
 * address. The script proposes and then reports what the user has to do. It
 * cannot approve or sign anything: that happens in the user's Terragent app
 * and wallet.
 *
 * Required:
 *   TERRAGENT_API_KEY       developer API key (tg_test_…) with the scopes
 *                           agents:read, agents:write, actions:read, actions:write
 *
 * First run, to register an agent (skipped when TERRAGENT_AGENT_ID is set):
 *   TERRAGENT_WALLET_ID     id of the user's wallet, copied from the Terragent app
 *   TERRAGENT_AGENT_NAME    name to register the agent under
 *
 * Later runs, to propose a transfer:
 *   TERRAGENT_AGENT_ID      id printed by the first run
 *   TERRAGENT_ASSET_ID      an assetId listed by GET /v1/meta
 *   TERRAGENT_AMOUNT        human amount as a decimal string, for example 1.5
 *   TERRAGENT_DESTINATION   address the mandate allows value to be sent to
 *
 * Optional:
 *   TERRAGENT_BASE_URL          defaults to https://terragent.tech
 *   TERRAGENT_DESCRIPTION       text shown to the user with the proposal
 *   TERRAGENT_IDEMPOTENCY_KEY   reuse it to repeat the same proposal safely
 *
 * Run it from this package after `pnpm build`, on Node 22.18 or later:
 *   node examples/propose-transfer.ts
 */
import {
  Terragent,
  TerragentApiError,
  TerragentError,
  formatUnits,
  parseUnits,
  transferProposal,
  type Agent,
} from "@terragent/sdk";

function optionalEnv(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

function requiredEnv(name: string): string {
  const value = optionalEnv(name);
  if (value === undefined) throw new Error(`Set the ${name} environment variable.`);
  return value;
}

async function findOrRegisterAgent(client: Terragent): Promise<Agent> {
  const agentId = optionalEnv("TERRAGENT_AGENT_ID");
  if (agentId !== undefined) return client.agents.get(agentId);

  // Registration is not idempotent and is never retried by the SDK. Keep the
  // id it prints and set TERRAGENT_AGENT_ID, so the next run reuses the agent.
  const agent = await client.agents.register({
    name: requiredEnv("TERRAGENT_AGENT_NAME"),
    description: "Registered by the @terragent/sdk propose-transfer example",
    walletId: requiredEnv("TERRAGENT_WALLET_ID"),
  });
  console.log(`Registered agent ${agent.id}. Set TERRAGENT_AGENT_ID=${agent.id} for the next run.`);
  return agent;
}

async function main(): Promise<void> {
  const baseUrl = optionalEnv("TERRAGENT_BASE_URL");
  const client = new Terragent({
    apiKey: requiredEnv("TERRAGENT_API_KEY"),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });

  const agent = await findOrRegisterAgent(client);
  console.log(`Agent "${agent.name}" (${agent.id}) is ${agent.status}.`);

  // A registered agent has no authority. The user grants it by creating and
  // confirming a mandate in the Terragent app; the SDK cannot do that.
  if (agent.currentMandateId === null) {
    console.log(
      "This agent has no confirmed mandate yet. Ask the wallet owner to create and confirm one " +
        "for it in the Terragent app, then run this again.",
    );
    return;
  }

  // Look the asset up, so the amount is converted with the right decimals.
  const assetId = requiredEnv("TERRAGENT_ASSET_ID");
  const meta = await client.meta();
  const asset = meta.assets.find((candidate) => candidate.assetId === assetId);
  if (asset === undefined) {
    const supported = meta.assets.map((candidate) => candidate.assetId).join(", ");
    throw new Error(`Asset ${assetId} is not supported here. Supported assets: ${supported}`);
  }

  // Amounts are exact: a decimal string becomes a bigint in base units.
  const amountBaseUnits = parseUnits(requiredEnv("TERRAGENT_AMOUNT"), asset.decimals);

  const proposal = transferProposal({
    agentId: agent.id,
    walletId: agent.walletId,
    mandateId: agent.currentMandateId,
    chainId: asset.chainId,
    assetId: asset.assetId,
    amountBaseUnits,
    destination: requiredEnv("TERRAGENT_DESTINATION"),
    description:
      optionalEnv("TERRAGENT_DESCRIPTION") ?? "Example transfer proposed with @terragent/sdk",
  });

  const idempotencyKey = optionalEnv("TERRAGENT_IDEMPOTENCY_KEY");
  const proposed = await client.actions.propose(
    proposal,
    idempotencyKey !== undefined ? { idempotencyKey } : {},
  );
  console.log(
    `Proposed ${formatUnits(amountBaseUnits, asset.decimals)} ${asset.symbol} as action ${proposed.action.id}` +
      (proposed.idempotentReplay
        ? " (this key was used before: the first result was returned)."
        : "."),
  );
  console.log(`Idempotency key: ${proposed.idempotencyKey}`);

  // Wait until Terragent has decided what the proposal needs. This only reads.
  const result = await client.actions.waitFor(proposed.action.id, {
    until: ["AWAITING_APPROVAL", "READY_TO_SIGN"],
    timeoutMs: 30_000,
  });

  switch (result.outcome) {
    case "blocked": {
      console.log(`Blocked. Reason: ${result.action.statusReason ?? "not given"}.`);
      for (const evaluation of result.action.policyEvaluations) {
        for (const check of evaluation.checks) {
          if (check.outcome !== "PASS") console.log(`  mandate: ${check.detail}`);
        }
      }
      for (const assessment of result.action.riskAssessments) {
        for (const check of assessment.checks) {
          if (check.outcome !== "PASS") console.log(`  risk: ${check.detail}`);
        }
      }
      break;
    }
    case "awaiting_approval":
      console.log(
        `Waiting for the user to approve it in the Terragent app${
          result.action.stateExpiresAt !== null ? ` before ${result.action.stateExpiresAt}` : ""
        }.`,
      );
      break;
    case "in_progress":
      console.log(
        result.action.status === "READY_TO_SIGN"
          ? "Within the mandate. Waiting for the user to sign it in their wallet."
          : `Still in progress (${result.action.status}).`,
      );
      break;
    case "timed_out":
      console.log(`No decision yet (${result.action.status}). Check again with actions.get().`);
      break;
    default:
      console.log(`The action ended as ${result.action.status}.`);
  }
}

main().catch((error: unknown) => {
  if (error instanceof TerragentApiError) {
    console.error(`${error.code} (HTTP ${error.status}): ${error.message}`);
    for (const detail of error.details) console.error(`  ${detail.path}: ${detail.message}`);
    if (error.requestId !== null) console.error(`Request id: ${error.requestId}`);
  } else if (error instanceof TerragentError) {
    console.error(`${error.name}: ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exitCode = 1;
});
