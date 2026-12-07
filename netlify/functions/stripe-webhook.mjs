// Stripe tells us a HindSited plan was paid, even if the buyer never came back to the site.
// Needs STRIPE_WEBHOOK_SECRET (this endpoint's whsec_...). Without it the endpoint refuses everything.
// The account is shared with other products, so anything that is not a HindSited plan session is
// acknowledged and ignored (answering 200 stops Stripe retrying events that are not ours).
import { stripe } from "../lib/stripe.mjs";
import { applyPlanSession, verifySignature } from "../lib/unlock.mjs";

export default async (req) => {
  const secret = Netlify.env.get("STRIPE_WEBHOOK_SECRET");
  if (!secret) return new Response("not configured", { status: 503 });
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("stripe-signature"), secret)) return new Response("bad signature", { status: 400 });
  let evt;
  try { evt = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  if (evt.type !== "checkout.session.completed" && evt.type !== "checkout.session.async_payment_succeeded") return Response.json({ ignored: evt.type });
  const o = evt.data && evt.data.object;
  if (!o || !o.metadata || o.metadata.app !== "hindsited") return Response.json({ ignored: "not a HindSited plan" });
  try {
    // Re-read from Stripe rather than trusting the event body.
    const s = await stripe("GET", "/checkout/sessions/" + encodeURIComponent(o.id));
    const r = await applyPlanSession(s);
    return Response.json(r);
  } catch (e) {
    console.error("hindsited stripe-webhook", e && e.message);
    return new Response("retry", { status: 502 }); // Stripe retries
  }
};

export const config = { path: "/api/stripe/webhook", method: "POST" };
