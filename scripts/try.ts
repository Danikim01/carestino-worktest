import { draftReply, extractFacts } from "../lib/ai.ts";
import type { Case } from "../lib/db.ts";
import { NOW } from "../lib/domain.ts";
import type { Order } from "../lib/domain.ts";
import { namesThirdParty } from "../lib/names.ts";
import { readPhoto } from "../lib/pipeline.ts";
import { evaluate } from "../lib/rules.ts";

process.loadEnvFile();

const [text, photoPath] = process.argv.slice(2);
if (!text) {
  console.error('Uso: npm run try -- "mensaje" [foto]');
  process.exit(1);
}

const order: Order = { product: null, price: null, deliveredAt: null };

try {
  const photos = photoPath ? [await readPhoto(photoPath)] : [];
  const messages: Case["messages"] = [
    { id: "N-01", author: "customer", text, photo: photoPath ?? null, sentAt: NOW },
  ];
  const started = performance.now();
  const facts = await extractFacts({ messages, order, photos });
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const verdict = evaluate(facts, order, NOW);
  console.log(`Hechos (${seconds} s):`, facts);
  console.log("Reglas:", verdict);
  const draft = await draftReply({
    case: {
      id: "try",
      revision: 0,
      riskReviews: {},
      ref: "N-01",
      customer: "",
      order,
      messages,
      analysis: "done",
      facts,
      verdict,
      draft: null,
      draftWarning: null,
      actionDone: false,
      shipmentStopped: false,
      shipmentMarkRequired: false,
      refundDecision: { status: "pending", reason: null },
      replyOwed: true,
      unreviewed: null,
      duplicateOf: null,
      status: "open",
    },
  });
  console.log(
    namesThirdParty(draft, "", facts.thirdPartyNames)
      ? "Borrador descartado: nombraba a otra persona."
      : `Borrador:\n${draft}`,
  );
} catch (error) {
  console.error("Falló la IA:", error instanceof Error ? error.constructor.name : typeof error);
  process.exit(1);
}
