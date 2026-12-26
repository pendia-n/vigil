import { pendingLetter, acknowledgeLetter } from "./customer-letters.js";
import { accountResponse, authenticatedAccount, handleAuth } from "./auth.js";
import { handleUnlock } from "./unlocks.js";
import { reconcileSubscription, stripeClient } from "./billing.js";

const tracks = [
	{ key: "VIGIL_MODE_Cybernetic_Serenade.mp3", title: "Vigil Mode — Cybernetic Serenade" },
	{ key: "I_live_in_an_island_song.mp3", title: "I Live in an Island" },
	{ key: "cds_song.mp3", title: "CDS Song" }
];

function json(body, status = 200) {
	return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

export async function handleExtension(request, env, pathname) {
	if (!env.DB || !env.JWT_SECRET) return json({ error: "Account service is unavailable." }, 503);
	if (pathname === "/api/extension/login" && request.method === "POST") {
		const response = await handleAuth(request, env, "/api/auth/login");
		const body = await response.json();
		if (!response.ok) return json(body, response.status);
		const token = response.headers.get("set-cookie")?.match(/^vigil_session=([^;]+)/)?.[1];
		if (!token) return json({ error: "Could not connect this extension." }, 500);
		return json({ token });
	}
	const bearer = request.headers.get("authorization");
	if (!bearer?.startsWith("Bearer ")) return json({ error: "Sign in to Vigil." }, 401);
	if (pathname === "/api/extension/logout" && request.method === "POST") {
		const headers = new Headers(request.headers);
		headers.set("cookie", "vigil_session=" + bearer.slice(7));
		return handleAuth(new Request(request, { headers }), env, "/api/auth/logout");
	}
	let account = await authenticatedAccount(request, env);
	if (!account) return json({ error: "Your connection expired. Sign in again." }, 401);
	if (account.stripe_customer_id && Date.now() - Number(account.billing_checked_at || 0) >= 60000) {
		try {
			await reconcileSubscription(env, account);
			account = await authenticatedAccount(request, env);
		} catch {
			return json({ error: "Could not verify your subscription. Try again shortly." }, 503);
		}
	}
	if (pathname === "/api/extension/letters" && request.method === "GET") return json({letter: await pendingLetter(env, account), username: account.username});
	if (pathname === "/api/extension/letters/read" && request.method === "POST") {
		const body = await request.json().catch(() => ({}));
		const ok = typeof body.letterId === "string" && await acknowledgeLetter(env, account, body.letterId);
		return json(ok ? {ok: true} : {error: "Letter not found."}, ok ? 200 : 404);
	}
	const {plan, trialEndsAt} = accountResponse(account);
	const plus = plan === "plus";
	if (pathname === "/api/extension/status" && request.method === "GET") {
		if (plan === "expired" && !new URL(request.url).searchParams.has("trialSupport"))
			return json({error:"Trial ended. Subscribe to Vigil Plus to continue."},403);
		return json({username:account.username, plan, trialEndsAt, paidUntil:plus ? account.subscription_period_end : null, checkedAt:Date.now(), music:plan !== "expired" && Boolean(env.MUSIC)});
	}
	if (!plus && pathname.startsWith("/api/extension/unlock/") && !["/api/extension/unlock/releases","/api/extension/unlock/confirm"].includes(pathname))
		return json({error:"Paid site unlocks require Plus."},403);
	if (pathname.startsWith("/api/extension/unlock/")) {
		if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) return json({error: "Unlock payments are unavailable."}, 503);
		return handleUnlock(request, env, account, stripeClient(env));
	}
	if (plan === "expired") return json({error:"Trial ended. Subscribe to Vigil Plus to continue."},403);
	if (pathname === "/api/extension/music" && request.method === "GET") {
		if (!env.MUSIC) return json({ error: "Music is temporarily unavailable." }, 503);
		const track = plus ? tracks[crypto.getRandomValues(new Uint32Array(1))[0] % tracks.length] : tracks[0];
		const object = await env.MUSIC.get(track.key);
		if (!object) return json({ error: "This track is temporarily unavailable." }, 503);
		return new Response(object.body, { headers: {
			"content-type": "audio/mpeg", "cache-control": "private, no-store",
			"x-content-type-options": "nosniff", "x-vigil-track": encodeURIComponent(track.title),
			"content-length": String(object.size), "x-vigil-plan": plan
		} });
	}
	return json({ error: "Not found" }, 404);
}
