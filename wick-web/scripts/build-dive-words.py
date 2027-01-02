#!/usr/bin/env python3
"""Background words for the dive (src/game/dive.ts) -> src/game/diveWords.json.

Takes ordinary words from the server's rank vocabulary in each play language.
No word that can be a puzzle answer is included, so a word on screen is never
the secret, and nothing crude is. usage: python3 scripts/build-dive-words.py"""
import json, os, random, re
here = os.path.dirname(os.path.abspath(__file__)); api = here + "/../../wick-api/src/"; N = 600
pool = json.load(open(here + "/../src/game/dailyPool.json"))
# Stems, matched at the start of a word, in all the languages at once.
NO = """sex porn rape rapi raping nazi suicid murder kill bitch shit fuck ass asses asshole slut whore dick cock terror slave genocid holoca abort
naked nude breast boob penis vagin trump biden obama clinton putin hitler cocain heroin gun shoot cancer racis gay lesb jew muslim islam christ catho assault abus
tortur crap damn hell bastard israel palest gaza isis babe dead death die dying died cunt tits pussy blood drug weapon bomb victim attack violen virgin
puta puto mierd joder follar coño polla culo cabr pendej verga matar mata muert asesin viola drog droga arma bomba vìct víctim ataqu sangre negro negra judi musulm cristian
putain merde salop encul conne connard bite couill nique chatte cul mort tuer tué meurtr viol drogue arme victim attaqu sang noir juif musulm chrét chreti esclav suicid
merda cazz stronz figa troia puttan culo fott vaffan morte morti morto ucci omicid stupr droga armi arma bomb vittim attacc sangu negr ebre musulm schiav
scheiß scheiss fick arsch hure nutte fotz schwanz möse tod tot töt mord mörd verge drogen waffe opfer angriff blut neger jude jüd moslem muslim christ sklav selbstmord krieg
war wars guerra guerre krieg isra usa russ ukrain hamas afd nsdap ss sexo sexe sesso
sarkozy berlusconi renzi jesús jésus gesù arabe race flüchtling gewalt crimen enfermedad malatt krankheit prison prigion died killer corps bomber bloody devil hated""".split()
bad = re.compile("^(" + "|".join(map(re.escape, NO)) + ")", re.I)
ZH = "死杀性奸妓毒枪血战军党政共习毛台独藏疆警犯罪尸裸屎尿操逼鸡贱妈爆炸恐怖暴自杀日美俄朝韩国疫病癌习近平主席社会主义革命民主示威抗议法轮黑屁监牺武斗领"
# English is the 046-wick-dive video's own hand-checked list, kept as it is in the file.
old = json.load(open(here + "/../src/game/diveWords.json"))
out = {"en": [w for w in old["en"] if w not in {p["en"] for p in pool} and not bad.match(w)]}
for lang in ("es", "fr", "it", "de", "zh"):
    raw = re.search(r"RAW = `(.*?)`", open(api + f"rankvocab/{lang}.ts").read(), re.S).group(1).split()
    answers = {w[lang].lower() for w in pool}
    ok = [w for w in raw if (len(w) == 2 and not set(w) & set(ZH) if lang == "zh" else 4 <= len(w) <= 12 and not bad.match(w)) and w.lower() not in answers]
    out[lang] = random.Random(3).sample(ok[: 3 * N], N)
json.dump(out, open(here + "/../src/game/diveWords.json", "w"), ensure_ascii=False, separators=(",", ":"))
print({k: len(v) for k, v in out.items()})
