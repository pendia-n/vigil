const api = globalThis.browser || globalThis.chrome;
const $ = selector => document.querySelector(selector);
let selectedSites = new Set();
let knownSites = new Set();
let letterChecked = false;
let currentState = { domains: [], session: null, stats: { pauses: 0, overrides: 0 } };

function showMessage(text) {
	$("#message").textContent = text || "";
}

async function send(type, data = {}) {
	const result = await api.runtime.sendMessage({ type, ...data });
	if (result && result.error) throw new Error(result.error);
	return result;
}

function selectedMinutes() {
	return $("#duration").value === "custom" ? Number($("#duration-value").value) * Number($("#duration-unit").value) : Number($("#duration").value);
}
function formatTime(seconds) {
	const safe = Math.max(0, Math.ceil(seconds) || 0);
	const days = Math.floor(safe / 86400);
	const hours = Math.floor(safe / 3600) % 24;
	const minutes = Math.floor(safe / 60) % 60;
	const tail = String(minutes).padStart(2, "0") + ":" + String(safe % 60).padStart(2, "0");
	return days ? days + "d " + String(hours).padStart(2, "0") + ":" + tail : safe >= 3600 ? Math.floor(safe / 3600) + ":" + tail : tail;
}

function render() {
	const online = Boolean(currentState.online);
	const expired = currentState.plan === "expired";
	const plusPlan = currentState.plan === "plus";
	for (const opt of $("#duration").options) opt.disabled = !plusPlan && Number(opt.value)>60;
	if (online && !plusPlan && Number($("#duration").value)>60) $("#duration").value="60";
	$("#session-actions").hidden = expired;
	$("#timer").hidden = expired;
	renderStudio();
	$("#connection").textContent = online
		? currentState.username + " · " + (currentState.plan === "plus" ? "Plus" : "Trial") + " · Connected"
		: expired ? "Trial ended · Subscribe to Plus to continue" : currentState.connectionError || "Sign in and connect to use Vigil.";
	$("#login-form").hidden = online || expired;
	$("#logout").hidden = !currentState.username;
	$("#domain").disabled = !online;
	$("#site-form button").disabled = !online;
	$("#plan-note").textContent = currentState.plan === "plus"
		? "Plus blocks all saved sites, within browser limits. Music is selected randomly."
		: "Seven days without a card · 3 sites · 1 session at a time · 60 minutes maximum. Plus required afterwards.";
	if (online && !plusPlan) $("#plan-note").textContent += " Ends " + new Date(currentState.trialEndsAt).toLocaleString();
	const active = currentState.session && currentState.session.endsAt > Date.now();
	const left = active && currentState.sessions?.length >= (currentState.plan === "plus" ? 5 : 1) ? Math.ceil((currentState.session.endsAt - Date.now()) / 1000) : selectedMinutes() * 60;
	$("#timer").textContent = formatTime(left);
	$("#live-dot").classList.toggle("active", Boolean(active));
	$("#live-dot").setAttribute("aria-label", active ? "Session active" : "Session inactive");
	$("#session-state").textContent = active ? "FOCUS IS IN SESSION" : "READY WHEN YOU ARE";
	$("#task-copy").textContent = active
		? (currentState.session.taskLabel || "Your chosen sites are paused for this session.")
		: "Choose a few sites, then start a session.";
	if (expired) {
		$("#session-state").textContent="TRIAL ENDED";
		$("#task-copy").textContent="Open your account to subscribe. Your saved sites stay on this device.";
	}
	const sessions = currentState.sessions || [];
	const atLimit = sessions.length >= (currentState.plan === "plus" ? 5 : 1);
	$("#session-actions").classList.toggle("hidden", atLimit);
	$("#locked-note").hidden = !active;
	$("#locked-note").textContent = "Active commitments stay locked. " + (currentState.plan === "plus" ? sessions.length + " / 5 sessions active." : "Trial allows one active session.");
	$("#logout").disabled = Boolean(active);
	$("#clear-data").disabled = Boolean(active);
	$("#active-sessions").replaceChildren();
	for (const session of sessions) {
		const row = document.createElement("p"); row.className = "permission-note";
		row.textContent = (session.taskLabel || "Focus") + " · " + formatTime((session.endsAt - Date.now()) / 1000) + " · " + session.domains.join(", ");
		$("#active-sessions").append(row);
	}
	$("#session-site-options").replaceChildren();
	for (const domain of currentState.activeDomains || []) {
		if (!knownSites.has(domain)) { selectedSites.add(domain); knownSites.add(domain); }
		const label = document.createElement("label");
		const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.checked = selectedSites.has(domain);
		checkbox.addEventListener("change", () => { if (checkbox.checked) selectedSites.add(domain); else selectedSites.delete(domain); render(); });
		label.append(checkbox, document.createTextNode(domain)); $("#session-site-options").append(label);
	}
	$("#start").disabled = !online || atLimit || !(currentState.activeDomains || []).some(domain => selectedSites.has(domain));
	$("#site-count").textContent = String(currentState.activeDomains?.length || 0) + " active / " + currentState.domains.length + " saved";
	$("#pause-count").textContent = String(currentState.stats.pauses || 0);
	const list = $("#sites");
	list.replaceChildren();
	for (const domain of currentState.domains) {
		const item = document.createElement("li");
		item.className = "site-item";
		const activeSite = currentState.activeDomains?.includes(domain);
		item.classList.toggle("inactive", !activeSite);
		const label = document.createElement("span");
		label.textContent = domain + (activeSite ? "" : " · inactive");
		const remove = document.createElement("button");
		remove.type = "button";
		remove.textContent = "×";
		remove.disabled = sessions.some(session => session.domains.includes(domain));
		remove.setAttribute("aria-label", "Remove " + domain);
		remove.addEventListener("click", async () => {
			try {
				currentState = await send("remove-domain", { domain });
				showMessage("");
				render();
			} catch (error) { showMessage(error.message); }
		});
		item.append(label, remove);
		list.append(item);
	}
	$("#empty-sites").classList.toggle("hidden", currentState.domains.length > 0);
}

async function refresh() {
	try {
		currentState = await send("complete-sites");
		currentState = await send("get-state");
		if (currentState.addError) showMessage(currentState.addError);
		render();
		if (currentState.online && !letterChecked) { letterChecked = true; showCustomerLetter(); }
	} catch (error) {
		showMessage(error.message || "Vigil could not load your local settings.");
	}
}

$("#site-form").addEventListener("submit", async event => {
	event.preventDefault();
	const field = $("#domain");
	const input = field.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
	const hostname = input.split(/[/?#]/)[0];
	if (!hostname || hostname.includes(":")) {
		showMessage("Enter a site domain, like youtube.com.");
		return;
	}
	const patterns = ["http://*." + hostname + "/*", "https://*." + hostname + "/*"];
	try {
		// Start both operations in the click handler. The background owns completion if this popup closes.
		const prepared = send("prepare-site", { domain: hostname });
		const permission = api.permissions.request({ origins: patterns });
		await prepared;
		const granted = await permission;
		if (!granted) {
			await send("cancel-site", { domain: hostname });
			showMessage("Site access was not granted.");
			return;
		}
		currentState = await send("complete-sites");
		if (currentState.addError) throw new Error(currentState.addError);
		field.value = "";
		showMessage("");
		render();
	} catch (error) {
		showMessage(error.message || "Could not add that site.");
	}
});

$("#start").addEventListener("click", async () => {
	try {
		const minutes = selectedMinutes();
		if (!Number.isFinite(minutes) || minutes < 1 || minutes > 525600) throw new Error("Choose one minute to 365 days.");
		if (currentState.plan !== "plus" && minutes>60) throw new Error("Choose up to 60 minutes during your trial.");
		if (!window.confirm("Block the selected sites for " + formatTime(minutes * 60) + (currentState.plan === "plus" ? "? Paid unlocks are optional." : "? The timer cannot be ended early in Vigil."))) return;
		currentState = await send("start-session", {
			minutes: selectedMinutes(),
			domains: (currentState.activeDomains || []).filter(domain => selectedSites.has(domain)),
			taskLabel: $("#task").value, note:$("#note").value, destination:$("#destination").value
		});
		showMessage("");
		render();
	} catch (error) { showMessage(error.message); }
});

$("#clear-data").addEventListener("click", async () => {
	if (!window.confirm("Clear your site list, focus session, and local counts from this browser?")) return;
	try {
		currentState = await send("clear-data");
		$("#task").value = "";
		showMessage("Your local Vigil data has been cleared.");
		render();
	} catch (error) { showMessage(error.message); }
});

const sound = $("#sound");
api.storage.local.get("focusSound").then(settings => {
	sound.checked = Boolean(settings.focusSound);
}).catch(error => showMessage(error.message));

sound.addEventListener("change", () => {
	api.storage.local.set({ focusSound: sound.checked }).catch(error => showMessage(error.message));
});
api.storage.onChanged.addListener((changes, area) => {
	if (area !== "local") return;
	if (changes.focusSound) sound.checked = Boolean(changes.focusSound.newValue);
	if (changes.domains || changes.sessions || changes.addError) {
		send("get-state").then(state => { currentState = state; render(); if (state.addError) showMessage(state.addError); }).catch(error => showMessage(error.message));
	}
});

$("#login-form").addEventListener("submit", async event => {
	event.preventDefault();
	$("#login").disabled = true;
	try {
		currentState = await send("login", { username: $("#username").value.trim(), password: $("#password").value });
		$("#password").value = "";
		render();
		if (!letterChecked) { letterChecked = true; showCustomerLetter(); }
		showMessage(currentState.connectionError || "Connected.");
	} catch (error) { showMessage(error.message); }
	finally { $("#password").value = ""; $("#login").disabled = false; }
});
$("#logout").addEventListener("click", async () => {
	try { currentState = await send("logout"); render(); }
	catch (error) { showMessage(error.message); }
});
window.addEventListener("offline", () => {
	send("offline").finally(refresh);
});
window.addEventListener("online", refresh);

for (const selector of ["#duration", "#duration-value", "#duration-unit"]) {
	$(selector).addEventListener("change", () => { $("#custom-duration").hidden = $("#duration").value !== "custom"; render(); });
	$(selector).addEventListener("input", render);
}
setInterval(refresh, 5000);
setInterval(() => {
	if (currentState.session && currentState.sessions?.length >= (currentState.plan === "plus" ? 5 : 1)) $("#timer").textContent = formatTime((currentState.session.endsAt - Date.now()) / 1000);
	if (currentState.sessions?.some(session => session.endsAt <= Date.now())) refresh();
}, 1000);


async function showCustomerLetter() {
	try {
		const result = await send("get-letter");
		if (!result.letter || !globalThis.VigilLetter) return;
		const marker = "letterSeen:" + result.letter.id;
		const seen = (await api.storage.local.get(marker))[marker];
		if (seen) { await send("read-letter", {letterId: result.letter.id}); return; }
		const container = $("#customer-letter");
		const previousFocus = document.activeElement;
		const popup = $("main.popup");
		popup.inert = true;
		container.hidden = false;
		const dispose = globalThis.VigilLetter.mountLetter(container, {
			username: result.username, month: result.letter.month, closeLabel: "Back to my focus",
			onClose: closeLetter
		});
		function closeLetter() {
			dispose(); container.hidden = true; popup.inert = false;
			container.removeEventListener("keydown", keydown);
			previousFocus?.focus();
		}
		function keydown(event) {
			if (event.key === "Escape") closeLetter();
			if (event.key === "Tab") {
				const buttons = [...container.querySelectorAll("button")].filter(button => !button.hidden);
				const index = buttons.indexOf(document.activeElement);
				event.preventDefault();
				buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
			}
		}
		container.addEventListener("keydown", keydown);
		container.focus();
		await api.storage.local.set({[marker]: true});
		await send("read-letter", {letterId: result.letter.id});
	} catch { /* A thank-you note never interrupts access to focus controls. */ }
}

let reportMonth = new Date();
reportMonth.setDate(1);
let lastView;
let previousUser;
const weekdays = ["Su","Mo","Tu","We","Th","Fr","Sa"];
function initStudio() {
	for (const [i,name] of weekdays.entries()) {
		const label = document.createElement("label");
		const box = document.createElement("input");
		box.type = "checkbox"; box.value = i; box.checked = i>0 && i<6;
		label.append(box,name);
		$("#days").append(label);
	}
	$("#repeat").onchange = () => $("#weekly").hidden = !$("#repeat").checked;
	$("#save").onclick = async () => {
		const time = $("#repeat").checked ? $("#time").value : "";
		if ($("#repeat").checked && (!time || !confirm("Automatically lock these sites at " + time + " on the selected days for " + formatTime(selectedMinutes()*60) + " each time? Active sessions cannot be stopped early. Paid site unlocks are optional."))) return;
		try {
			currentState = await send("preset",{name:$("#preset-name").value, minutes:selectedMinutes(),
				taskLabel:$("#task").value,note:$("#note").value,destination:$("#destination").value,
				domains:currentState.activeDomains.filter(domain=>selectedSites.has(domain)),time,
				days:Array.from(document.querySelectorAll("#days input:checked"),el=>Number(el.value))});
			$("#saved").textContent = "Saved. Find this preset above the timer.";
			$("#preset-name").value = "";
			render();
		} catch(e) { $("#saved").textContent=e.message; }
	};
	$("#dismiss").onclick = async () => { await send("report-read"); await refresh(); };
	for(const [id,delta] of [["prev",-1],["next",1]]) $("#"+id).onclick=()=>{
		reportMonth.setMonth(reportMonth.getMonth()+delta);
		drawCalendar(currentState.progress.history);
	};
	$("#share").onclick=()=>saveCard(currentState.progress.history);
	$("#card").onclick=()=>saveCard(currentState.progress.history.slice(-1));
	$("#invite").onclick=()=>draftPartner(false);
	$("#results").onclick=()=>draftPartner(true);
}
function draftPartner(results) {
	const input = $("#partner");
	input.required=true;
	if (!input.reportValidity() || /[?&#,;]/.test(input.value)) return;
	const session=currentState.sessions[0];
	const text=results ? "Here’s how my focus sessions went. "+totals(currentState.progress.history)
		: session ? "I’m focusing until "+new Date(session.endsAt).toLocaleString()+". Could you check in with me then?"
		: "I’m planning a "+selectedMinutes()+" minute focus session. Could you check in with me afterwards?";
	location.href="mailto:"+encodeURIComponent(input.value)+"?subject=Vigil%20check-in&body="+encodeURIComponent(text);
}
function totals(rows) {
	return rows.length+" sessions · "+rows.reduce((n,r)=>n+r.minutes,0)+" min · "+rows.reduce((n,r)=>n+r.pauses,0)+" pauses";
}
function drawCalendar(rows) {
	const year=reportMonth.getFullYear(), month=reportMonth.getMonth();
	const grid=$("#calendar");
	grid.replaceChildren(...weekdays.map(name=>{const el=document.createElement("span");el.textContent=name;return el;}));
	$("#month").textContent=reportMonth.toLocaleDateString(undefined,{month:"long",year:"numeric"});
	$("#next").disabled=reportMonth >= new Date(new Date().getFullYear(),new Date().getMonth(),1);
	$("#daily").textContent="Select a day for its totals.";
	for(let i=0;i<reportMonth.getDay();i++) grid.append(document.createElement("i"));
	for(let d=1;d<=new Date(year,month+1,0).getDate();d++){
		const date=new Date(year,month,d);
		const day=rows.filter(r=>new Date(r.end).toDateString()===date.toDateString());
		const cell=document.createElement("button");
		cell.textContent=d;
		cell.disabled=!day.length;
		cell.title=totals(day);
		cell.onclick=()=>$("#daily").textContent=d+" · "+totals(day);
		grid.append(cell);
	}
}
function renderStudio(){
	const {progress:book,plan,username}=currentState;
	if(previousUser && previousUser!==username){
		for(const id of ["partner","destination","note","task","preset-name"]) $("#"+id).value="";
		$("#saved").textContent="";
		$("#repeat").checked=false;
		$("#weekly").hidden=true;
	}
	previousUser=username;
	$("#studio").hidden=!book;
	if(!book){lastView=null;return;}
	const key=JSON.stringify([book,plan,username,new Date().toDateString()]);
	if(key===lastView)return;
	lastView=key;
	const plus=plan==="plus";
	$("#repeat").disabled=!plus;
	if(!plus){$("#repeat").checked=false;$("#weekly").hidden=true;}
	const rows=book.history;
	const last=rows.at(-1);
	$("#recap").hidden=!last || !book.unread;
	if(last) $("#summary").textContent=last.minutes+" minutes · "+last.pauses+" pauses · "+last.returns+" returns · "+last.unlocks+" sites unlocked";
	const dates=new Set(rows.map(r=>new Date(r.end).toDateString()));
	const day=new Date();
	if(!dates.has(day.toDateString())) day.setDate(day.getDate()-1);
	let streak=0;
	while(dates.has(day.toDateString())){streak++;day.setDate(day.getDate()-1);}
	$("#totals").textContent=(plus?"All history":"Last 7 days")+" · "+streak+" day streak\n"+totals(rows);
	drawCalendar(rows);
	$("#patterns").hidden=!plus;
	const heat=$("#heat");
	heat.replaceChildren();
	const max=Math.max(1,...Object.values(book.heat));
	for(const text of ["","00","04","08","12","16","20",...weekdays.flatMap((name,i)=>[name,...Array.from({length:6},(_,j)=>book.heat[i*6+j]||0)])]){
		const cell=document.createElement("span"); cell.textContent=text;
		if(typeof text==="number")cell.style.background="rgba(210,65,136,"+text/max+")";
		heat.append(cell);
	}
	const list=$("#presets");list.replaceChildren();
	for(const [i,p] of book.presets.entries()){
		const row=document.createElement("div"), use=document.createElement("button"), remove=document.createElement("button");
		use.textContent=p.name+" · "+p.minutes+" min";
		use.disabled=!plus && i>0;
		use.onclick=()=>{
			if(p.domains.some(d=>!currentState.activeDomains.includes(d)))return showMessage("Restore missing sites before using this preset.");
			selectedSites=new Set(p.domains);
			$("#duration").value="custom";$("#custom-duration").hidden=false;
			$("#duration-unit").value="1";$("#duration-value").value=p.minutes;
			$("#task").value=p.taskLabel;$("#note").value=p.note;$("#destination").value=p.destination;
			render();$("#timer").scrollIntoView();
		};
		remove.textContent="Delete";
		remove.onclick=async()=>{
			if(!confirm("Delete this preset and any future repeats?"))return;
			try{currentState=await send("preset",{remove:p.id});render();}catch(e){showMessage(e.message);}
		};
		row.append(use,remove);
		if(p.time)row.append(document.createElement("br"),p.days.map(d=>weekdays[d]).join(" ")+" · "+p.time+" · "+(plus?p.status||"Scheduled":"Paused"));
		list.append(row);
	}
}
function saveCard(rows){
	const canvas=document.createElement("canvas");
	canvas.width=1200;canvas.height=630;
	const pen=canvas.getContext("2d");
	const bg=pen.createRadialGradient(1030,90,20,840,180,970);
	bg.addColorStop(0,"#693c6a");bg.addColorStop(1,"#13121f");
	pen.fillStyle=bg;pen.fillRect(0,0,1200,630);
	pen.drawImage($(".brand-row img"),935,65,140,140);
	pen.fillStyle="#efafd9";pen.font="bold 32px sans-serif";pen.fillText("V I G I L     /     F O C U S",80,125);
	pen.fillStyle="#fff";pen.font="italic 88px Georgia";pen.fillText("I made time for my work.",80,320,1040);
	pen.font="40px sans-serif";pen.fillText(totals(rows),80,490,1040);
	const link=document.createElement("a");link.download="vigil-focus.png";link.href=canvas.toDataURL();link.click();
}

initStudio();
refresh();
