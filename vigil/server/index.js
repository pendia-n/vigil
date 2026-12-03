import { paymentReceipt } from "./payment-receipt.js";
import { handleAuth } from "./auth.js";
import { handleBilling, handleStripeWebhook } from "./billing.js";
import { handleExtension } from "./extension.js";

function withCors(response, request, env) {
	const origin = request.headers.get("origin");
	if (!origin) return response;
	const allowed = new Set([new URL(request.url).origin, ...(env.EXTENSION_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean)]);
	if (!allowed.has(origin)) return response;
	const headers = new Headers(response.headers);
	headers.set("access-control-allow-origin", origin);
	headers.set("access-control-allow-credentials", "true");
	headers.set("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
	headers.set("access-control-allow-headers", "content-type, stripe-signature, authorization");
	headers.append("vary", "Origin");
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		let response;

		if (url.pathname.startsWith("/api/")) {
			if (request.method === "OPTIONS") {
				response = new Response(null, { status: 204 });
			} else if (url.pathname === "/api/health" && request.method === "GET") {
				response = Response.json({ name: "Vigil", status: "ok", accounts: Boolean(env.DB && env.JWT_SECRET), billing: Boolean(env.DB && env.JWT_SECRET && env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET), music: Boolean(env.MUSIC) });
			} else if (url.pathname === "/api/payment-receipt") {
				try { response = await paymentReceipt(request, env); }
				catch { response = Response.json({error: "We could not verify your payment yet. Please try again."}, {status: 503}); }
			} else if (url.pathname === "/api/stripe/webhook" && request.method === "POST") {
				response = await handleStripeWebhook(request, env);
			} else if (url.pathname.startsWith("/api/extension/")) {
				try { response = await handleExtension(request, env, url.pathname); }
				catch (error) {
                    console.error("Extension service failed", { path: url.pathname, type: error?.type, code: error?.code, param: error?.param });
                    response = Response.json({ error: url.pathname.endsWith("/checkout") ? "Checkout could not open. Please try again shortly." : "Vigil could not verify your account. Try again shortly." }, { status: 503 });
                }
			} else if (url.pathname.startsWith("/api/auth/")) {
				response = await handleAuth(request, env, url.pathname);
			} else if (url.pathname.startsWith("/api/billing/")) {
				response = await handleBilling(request, env, url.pathname);
			} else {
				response = Response.json({ error: "Not found" }, { status: 404 });
			}
			return withCors(response, request, env);
		}

		return env.ASSETS.fetch(request);
	},
};
