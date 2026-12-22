import express from "express";
import axios from "axios";

const app = express();
app.use(express.json({ limit: "2mb" }));

const WAHA_URL = (process.env.WAHA_URL || "").replace(/\/$/, "");
const WAHA_KEY = process.env.WAHA_API_KEY || "";
const DEEPL_KEY = process.env.DEEPL_API_KEY || "";
const SESSION = process.env.WAHA_SESSION || "default";
const PORT = process.env.PORT || 3000;

const DEEPL_LANG = {
  DE:"DE", EN:"EN-US", TR:"TR", ES:"ES", PT:"PT-BR",
  RU:"RU", UK:"UK", ZH:"ZH-HANS", TWN:"ZH-HANT"
};

function langFromName(name=""){
  const n = name.toLowerCase();
  if(n.includes("deutsch")||n.includes("german")) return "DE";
  if(n.includes("türk")||n.includes("turk")) return "TR";
  if(n.includes("english")) return "EN";
  if(n.includes("español")||n.includes("espanol")||n.includes("span")) return "ES";
  if(n.includes("portugu")) return "PT";
  if(n.includes("русский")||n.includes("russ")) return "RU";
  if(n.includes("україн")||n.includes("ukrain")) return "UK";
  if(n.includes("台灣")||n.includes("taiwan")||n.includes("繁體")||n.includes("tradition")) return "TWN";
  if(n.includes("中文")||n.includes("chinese")||n.includes("china")) return "ZH";
  return null;
}

let groups = [];
let lastGroupsFetch = 0;

async function loadGroups(){
  if(!WAHA_URL) return [];
  try{
    const r = await axios.get(`${WAHA_URL}/api/${SESSION}/chats`, {
      headers: { "X-Api-Key": WAHA_KEY }, params: { limit: 200 }, timeout: 15000
    });
    const chats = Array.isArray(r.data) ? r.data : (r.data.chats || []);
    groups = chats.map(c=>{
      const rawId = typeof c.id === "string" ? c.id : (c.id?._serialized || c.id?.id || "");
      const name = c.name || c.subject || "";
      return { id: rawId, name, lang: langFromName(name) };
    }).filter(g=>g.id.endsWith("@g.us") && g.lang);
    lastGroupsFetch = Date.now();
    console.log("Groups:", groups);
    return groups;
  }catch(e){ console.log("loadGroups error", e.response?.data || e.message); return groups; }
}

async function deepl(text, target){
  const r = await axios.post("https://api-free.deepl.com/v2/translate",
    new URLSearchParams({ text, target_lang: DEEPL_LANG[target]||target }),
    { headers: { Authorization: `DeepL-Auth-Key ${DEEPL_KEY}`, "Content-Type":"application/x-www-form-urlencoded" }, timeout: 15000 }
  );
  return r.data.translations[0].text;
}

async function sendText(chatId, text){
  await axios.post(`${WAHA_URL}/api/${SESSION}/chats/${chatId}/messages`, { text, session: SESSION }, { headers: { "X-Api-Key": WAHA_KEY }, timeout: 15000 });
}

const seen = new Set();
app.get("/", (req,res)=>res.send("trk-bot running. Groups: "+groups.map(g=>g.name+"="+g.lang).join(", ")));
app.get("/groups", async (req,res)=>{ await loadGroups(); res.json(groups); });

app.post("/webhook", async (req,res)=>{
  res.sendStatus(200);
  try{
    const body = req.body || {};
    if(body.event !== "message" && body.event !== "message.any") return;
    const p = body.payload || {};
    if(p.fromMe) return;
    const text = (p.body || "").trim();
    if(!text || text.startsWith("/")) return;
    if(p.id && seen.has(p.id)) return;
    if(p.id) { seen.add(p.id); if(seen.size>500) seen.clear(); }

    const chatId = typeof p.from === "string" ? p.from : (p.from?._serialized || p.from?.id || "");
    if(Date.now()-lastGroupsFetch > 60000) await loadGroups();
    const source = groups.find(g=>g.id===chatId);
    const sender = p._data?.notifyName || p.fromName || p._data?.pushName || "Jemand";
    const sourceLang = source?.lang || "EN";

    for(const target of groups){
      if(target.id===chatId) continue;
      if(target.lang===sourceLang) continue;
      try{
        const translated = await deepl(text, target.lang);
        const out = `[${sourceLang} → ${target.lang}] ${sender}: ${translated}`;
        await sendText(target.id, out);
      }catch(e){ console.log("Forward fail", target.name, e.response?.data || e.message); }
    }
  }catch(e){ console.log("webhook error", e.message); }
});

app.listen(PORT, async ()=>{ console.log("Listening on", PORT); await loadGroups(); });
