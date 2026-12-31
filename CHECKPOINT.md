# PineCheck — CHECKPOINT

> מסמך מצב מלא. נכתב מתוך הקבצים בפועל (לא מהזיכרון). מכסה: מה המוצר, כל דף, כל פיצ'ר, המנוע, מערכת העיצוב, ההיסטוריה, הפריסה, והלקחים.
> **מיקום נוכחי:** `C:\claude.home\pinecheck` (הועבר מ-`OneDrive\Desktop\pinecheck`).
> **תאריך:** 2026-07-13. **עודכן מול הקוד:** 2026-12-31 (§7, §11i, §11k, §12; קודם 2026-12-30: §7, §11i, §11j, §12; קודם 2026-11-11: §2, §3, §4, §10, §11b).

---

## 1. מה זה PineCheck

כלי בדיקה **סטטי** ל-Pine Script v6 (שפת TradingView), עטוף כפלטפורמת SaaS. הרעיון: לפני שמעלים אינדיקטור/אסטרטגיה ל-TradingView Pine Editor ומריצים — מריצים אותו קודם דרך PineCheck ותופסים טעויות נפוצות. מטאפורה: "pre-flight checklist" לפני המראה.

**מה זה כן:** linter/validator סטטי + מחשבן-שפיות לביצועים + סורק דפוסי נרות + גרף הדגמה.
**מה זה לא:** לא מריץ Pine, לא מדמה עסקאות אמיתיות, לא backtester אמיתי, לא מחליף TradingView. הכל **קירוב שקוף** — כל קונסטרוקציה שמדולגת/מקורבת מופיעה בדוח.

**עקרון אדריכלי-על:** קבצי HTML עצמאיים, **אפס תלויות רשת בזמן ריצה** (מלבד Google Fonts קוסמטי, ו-React/Babel לדמו בלבד). אין build step, אין backend, אין דאטהבייס. פריסה = הגשת קבצים סטטיים.

**שפה:** אנגלית בלבד (החלטת מוצר 2026-07-11). מנגנון התרגום לעברית נשאר רדום בקוד אך נעול על אנגלית.

---

## 2. מבנה הקבצים (`site/`)

| קובץ | גודל | שורות | תפקיד |
|---|---|---|---|
| `index.html` | 615KB | 7,004 | **האפליקציה** — כל הכלי (6 טאבים + מנוע 45 הכללים + ספריית הגרפים Lightweight Charts מוטמעת inline) |
| `home.html` | 111KB | 1,166 | דף נחיתה שיווקי |
| `docs.html` | 70KB | 518 | מדריך מלא + מדיניות פרטיות |
| `login.html` | 33KB | 395 | מסך התחברות/הרשמה (זיהוי מקומי, לא אימות אמיתי) |
| `pricing.html` | 27KB | 321 | תוכניות Free/Pro |
| `demo.html` | 24KB | 409 | סרטון מוצר מונפש (React + animations.jsx) |
| `animations.jsx` | 29KB | 856 | מנוע טיימליין לדמו (Stage/Sprite/easing) |
| `tweaks-panel.jsx` | 25KB | 541 | פאנל כוונון עיצוב צף (React, אופציונלי) |
| `package.json` | — | — | קונפיג פריסה: `scripts.start` מריץ `npx serve` |

**מפת ניווט בין הדפים:** home ↔ docs ↔ login ↔ pricing ↔ index (האפליקציה). כל הקישורים אומתו — אף אחד לא שבור.

---

## 3. האפליקציה (`index.html`) — 7 הטאבים

ניווט (מאז 2026-11-13): **topbar דביק** עם Reality / Check / Performance / Library וכפתור **Labs** שפותח תפריט עם Tester / Chart / Patterns. האפליקציה נפתחת על Reality; קישור שיתוף `#code=` נפתח על Check. מזהי הטאבים (`data-tab`, `data-panel`) לא השתנו. `LABS_TABS` ו-`openLabsMenu`/`closeLabsMenu` ליד `activateTab`. (מחלקות ה-CSS עדיין נקראות `.dock-*` — שם היסטורי; הדוק הצף ותפריט "More" הוסרו). מסך פתיחה (splash) עם "כניסה מהירה" או "הגדרת פרופיל" (נשמר ב-localStorage בלבד, לא חשבון בענן).

### 3.1 Check (Validator)
עורך קוד עם **הדגשת תחביר אמיתית** (טוקנייזר עצמי — מילות מפתח בזהב, strings בענבר, מספרים, namespaces). כפתורים: Run check (⌘/Ctrl+Enter), Clear, Clean/Buggy example, Share link (קידוד ב-hash של URL), Save to library.
פלט: באנר סטטוס, מד מוכנות 0–100 (100 פחות 20 לשגיאה, 8 לאזהרה, 2 ל-info), פס התפלגות חומרה, כרטיסי ממצאים עם "קפוץ לשורה".
**עוגן רגרסיה:** דוגמה בעייתית → **בדיוק 14 ממצאים** (7 error / 3 warning / 4 **info** — שם החומרה במנוע הוא `info`, לא "note"). דוגמה נקייה → 0.
**אכיפה אוטומטית:** `node tests/regression.mjs` (zero-dep, 2026-07-18) — מריץ את `runAllChecks` האמיתי ב-vm sandbox ובודק: 45 rule IDs, עוגן 14 (7/3/4), clean=0 errors, S2 יורה על תג גרסה כפול, DOCTYPE בכל דף (שומר קורפציה), אפס ספירות ישנות (29/36/38/41/44, כולל "44 rules" ו-"/44"), אפס טענות bilingual, וכרטיסי הקטגוריות ב-docs תואמים לספירת המנוע (S/R/A/T).

### 3.2 Tester
**לא backtester אמיתי.** סימולציית בקטסט מקורבת: מקור נתונים (DEMO:MIXED/BULL/BEAR/RANGE/WILD או CSV), אופק, seed. פלט: כרטיסי סטטיסטיקה (Net/PF/Win%/Max DD), Equity + Buy&Hold מסונכרנים, טבלת עסקאות עם זברה, כותרת דביקה, צ'יפי Long↗/Short↘.

### 3.3 Chart
גרף אינטראקטיבי (Lightweight Charts™ מוטמע inline). **מחובר לסקריפט שבעורך** — סורק `ta.ema`/`ta.sma` וכו' ומצייר עם התקופות שנמצאו. **שלד shimmer** בטעינה + **מצב-ריק** דו-לשוני (נוסף 2026-07-11). תיוג ברור: הדגמה ויזואלית, לא נתוני מסחר אמיתיים.

### 3.4 Patterns (שודרג 2026-07-11)
סורק דפוסי נרות יפניים (19 דפוסים), מדרג לפי תוחלת קדימה. פיצ'רים שנוספו:
- **כרטיס "How to read"** מתקפל — מסביר מופעים/פגיעה/תוחלת/יתרון.
- **עוגן `/50`** בתא הפגיעה (סף המקריות).
- **‏popover נגיש** (`pcInfoBtn`) בכותרות במקום `title`.
- **ניווט מופעים** (`#paNav`) — צ'יפ `‹ 3/12 ›` + חיצים לקפיצה בין מופעי הדפוס על הגרף.
- **חיצי ↑↓** בטבלאות (אקטיבציה Enter/Space דרך delegate גלובלי — **לא להוסיף handler מקומי**, גורם double-click).

### 3.5 Performance (Edge Assessment)
מחשבון שפיות: קלטים trades / win rate / avg win / avg loss → R ratio, breakeven (‎100/(1+R)‎), מרווח מעל breakeven, expectancy, ופסק-דין. מתמלא אוטומטית מהריצה האחרונה בטסטר. Red Flags מוצלבים מול הוולידטור (ממצאי repaint), ו-Monte Carlo של 300 ערבובי סדר-עסקאות ל-drawdown (דורש 10+ עסקאות, לא seeded).
> טאב **Coverage** שתואר כאן בעבר לא קיים באפליקציה. ה-CSS שלו (`.rule-card`, `.coverage-intro` וכו') נותר יתום; קטלוג הכללים המלא חי ב-`docs.html#checks`.

### 3.6 Library
שמירה/טעינה/מחיקה מקומית (localStorage). השוואת גרסאות עם LCS diff עצמאי (ירוק=נוסף, אדום=הוסר).

### 3.7 Reality (Reality Gap, נוסף 2026-11-11)
המשתמש מעלה שני קבצים שייצא מ-TradingView — **יומן התראות (CSV)** ו-**רשימת עסקאות (CSV)** — ומקבל דוח: אילו סיגנלים מהבקטסט נורו בלייב ואילו לא. הכול רץ בדפדפן, שום קובץ לא נשלח.
- **משבצת (slot)** = חותמת זמן אחת בבקטסט. **ghost** = משבצת בלי התראה. **phantom** = התראה בלי משבצת. **duplicate** = יותר התראות משורות במשבצת.
- המדד המרכזי: **Ghost P&L** — הרווח שהבקטסט מציג מעסקאות שלא נורו בלייב.
- אם יש סקריפט בעורך, הדוח מריץ `runAllChecks` ומציג את כללי R1/R2/R4/R5/R6/R7 (לפער) ו-A2/A4 (לכפילויות) עם קפיצה לשורה.
- **הקוד לא ב-`index.html`**: מודולי ES תחת `site/gap/` — `csv.js`, `parse-trades.js`, `parse-alerts.js`, `match.js`, `report.js` (טהורים, נבדקים ב-Node) ו-`ui.js` (היחיד שנוגע ב-DOM). ב-`index.html` יש רק markup ו-CSS.
- **בדיקות:** `node --test tests/gap.test.mjs` (24 בדיקות, קובצי דוגמה ב-`tests/fixtures/gap/`).
- **לא מאומת:** מבנה קובצי הייצוא האמיתיים. שמות העמודות נשענים על טבלאות כינויים (`TRADE_ALIASES`, `ALERT_ALIASES`) עם מיפוי ידני כגיבוי. זוג הקבצים האמיתי הראשון צריך להפוך לקובץ דוגמה.
- **החלטות פתוחות:** ספי פסק הדין (`THRESHOLDS` ב-`report.js`), וכתובת רשימת ההמתנה (`GAP_WAITLIST_URL` ב-`ui.js`, ריק = השורה מוסתרת).
- מסמכים: `docs/superpowers/specs/2026-11-11-reality-gap-report-design.md`, `docs/superpowers/plans/2026-11-11-reality-gap-report.md`.

---

## 4. מנוע הבדיקה — 45 כללים

**טכניקה:** `maskLine()` ממסך strings/comments, `findCalls()` מחלץ קריאות פונקציה עם ספירת סוגריים מאוזנת. עובד על **טקסט + regex ממוקדים**, לא AST מלא. פונקציות מנוע (אל תיגע): `runAllChecks`, `maskLine`, `findCalls`, `paScan`, `stRun`.

**45 כללים** בארבע קטגוריות:
- **S0–S26** (27 תחביר): גרסה, נקודת כניסה, `bool=na`, חלוקת int, `[]` על UDT, פרמטרים שהוסרו ב-v6, `ta.*` stateful מקונן, `strategy.*` ב-`indicator()`, ועוד.
- **R1–R9** (9 repaint; R9 נוסף בשלב 7: `request.security` על טיים־פריים אחר בלי `[1]`): `lookahead_on` בלי offset, חוסר `barstate.isconfirmed`, עיכוב pivot, `calc_on_every_tick`, טיקר סינתטי + `strategy.entry`, ועוד.
- **A1–A6** (6 alerts): placeholder `{{ }}` ב-`alert()`, חוסר `freq_once_per_bar_close`, JSON webhook.
- **T1–T3** (3 strategy realism): חוסר עמלה/slippage/מרווח מפורש.

> ⚠️ **המספר גדל מ-29→38→41** לאורך הפרויקט (המשתמש החליף קבצים מ-Claude Design תוך כדי). **45 הוא הנכון כרגע** (R9 נוסף 2026-11-25; המסלול המלא: 29→38→41→44→45). כל אזכור של 44/41/38/36/29 באתר = באג-שאריות.

---

## 5. מערכת העיצוב — "זכוכית שחורה" + דפוסי SaaS

**פלטה:** רקע כמעט-שחור (`#070C0A`), ירוק שמפניה (`#2FBF71`) כצבע דגל, צבעים סמנטיים (ירוק=עבר, כתום=אזהרה, אדום=שגיאה, כחול=מידע). זכוכית: `backdrop-filter blur` + גבולות שקופים.

**טיפוגרפיה:** GFS Didot (וורדמארק לטיני), **Frank Ruhl Libre** (כותרות מעורבות עברית+לטינית דרך `--font-serif-he` — תיקן קלאש פונטים), Heebo (גוף), JetBrains Mono (קוד/מספרים).

**טוקני תנועה:** `--ease-standard/-out/-spring`, `--dur-instant/fast/base/reveal/hero`. (spring easing + גרדיאנט בכותרות = **מכוון**, זהות "glass cockpit", לא AI-slop.)

### דפוסי SaaS שהוזרקו (בהשראת qodo/zerve/kiro/stackgen, 2026-07-11/13)
שפת עיצוב אחת על home + docs + login + pricing:
- **`.codewin`** — חלון קוד אמיתי: עורך Pine עם הדגשת תחביר → פאנל ממצאים חי (R1/R3/A2/R2) + טבעת מוכנות 35/41. (ב-home hero וב-login aside.)
- **`.statband`** — רצועת מטריקות רחבה (41 / 0 uploads / 19 patterns / <1s / v6). (home, docs, pricing.)
- **`.surfaces`** — preview-tabs (Check/Tester/Chart/Patterns) עם **סמן עכבר מדומה** שעושה auto-tour; hover עוצר ומעביר שליטה. (home בלבד.) *לקח: IntersectionObserver לא אמין בחלונית preview — בדיקת `getBoundingClientRect` בתוך `setInterval` במקום.*
- **`.bento`** — grid אסימטרי (תא-ענק + תאים תומכים). (home features, docs categories, pricing "what you get".)

הרכיבים המשותפים מתועדים ב-`.superpowers/sdd/design-components.md`.

---

## 6. מסך התחברות ופרטיות

**לא אימות אמיתי** (דורש backend). "זיהוי מקומי" הוגן: כניסה מהירה / פרופיל אופציונלי, נשמר ב-localStorage בלבד, גילוי כתוב בממשק. כל כפתורי OAuth/guest → פותחים את האפליקציה. login מקשר ל-`docs.html#privacy` (קיים ומלא: עיבוד מקומי, אפס העלאה, localStorage בלבד, אפס מעקב).

---

## 7. פריסה (Deployment)

- **GitHub:** `origlisko-dot/preflight-pine`
- **Railway:** פרויקט `0132eb33-6c8c-4963-9069-d7d1cf365ca8`, URL: `https://preflight-pine-production.up.railway.app`
- **Railway (שירות לכידה):** שירות `pinecheck-capture` (`76cdd29a-4e8a-494b-9cc8-700c9ef0b0f5`) באותו פרויקט, URL: `https://pinecheck-capture-production.up.railway.app`, volume ב-`/data`, watch paths `/server/**`; מחובר לאתר דרך `captureUrl` ב-`site/config.js` (ראה §11i).
- **מנגנון:** Railway בונה משורש המאגר. אין קובץ קונפיג של Railway: `railway.json` (וגם `site/railway.json`, שלא היה בשימוש) הוסרו ב-2026-11-26, כי Railway מפסיקה לקרוא קובצי Config as Code ב-2026-12-01 ("hard cutoff"), ובלוח הבקרה השדות נעולים כל עוד הקובץ קיים. פקודת ההפעלה היא `scripts.start` ב-`package.json` שבשורש (`serve site -l $PORT`; החבילה `serve` מוצמדת ב-`dependencies` עם `package-lock.json` ומותקנת ב-build, בלי הורדה בהפעלה — §11k), ש-Railway מזהה לבד; ה-builder ומדיניות ה-restart נמצאים בהגדרות השירות בלוח הבקרה. ‏auto-deploy בכל דחיפה ל-`main` ב-GitHub.
- **Healthcheck:** לשירות הלכידה מוגדר `/healthz` (§11i). לשירות האתר — Healthcheck Path `/` בלוח הבקרה (צעד בעלים, §11k), כדי ש-Railway לא תנתב תנועה לפני שהשרת מאזין.
- **Remote:** `origin` חובר מחדש ב-2026-11-13. ההיסטוריה ב-GitHub (commit יחיד `791f031` מ-2026-07-01, מבנה שטוח) מוזגה לתוך `main` עם `--allow-unrelated-histories`, בלי force push.
- **מקומית:** `.claude/launch.json` מגדיר שרת "pinecheck" עם `autoPort:true` (הפורט 3457 מועדף, נופל לפורט פנוי).
- כל דחיפה מעלה את השינויים לאוויר מיד, ולכן דורשת אישור מפורש.

---

## 8. היסטוריית העבודה (git — 12 commits מ-baseline)

```
192e22d Fix home.html: define missing --error/warn/info-dim tokens
6e0fb13 Docs + Login: apply shared SaaS design language
a87a2d9 Pricing page: apply shared SaaS design language
ce1a832 Home redesign: SaaS patterns (qodo/zerve/kiro/stackgen)
a472edf Fix pricing.html: restore from corruption (< to m) + English-only
54e569f English-only product: lock language to EN
c83d63e Typography: unify mixed-script headings (--font-serif-he)
136a48b Chart empty state: contextually correct hint
61765e5 Chart tab: real loading skeleton + empty state
78b0041 docs: fix stale R1-R6 → R1-R8
0e4563c Home: fix stray "36 checks" → 41
8621942 Baseline: after Claude Design import + patterns upgrade
```

**סבבים עיקריים:**
1. **ייבוא מ-Claude Design** — 6 דפים יובאו מפרויקט "Pine Script strategy tester interface", תוקנו רגרסיות (29→38→41, ‏R1-R6→R1-R8), animations.jsx חולץ (היה חסר ושבר את demo בשקט).
2. **SDD finish-product** — 6 משימות על כל הדפים, סקירה סופית READY.
3. **אנגלית בלבד** — נעילת lang, תרגום titles/meta.
4. **טיפוגרפיה** — תיקון קלאש הפונטים.
5. **Home redesign** — 4 רכיבי SaaS.
6. **החלה על docs/login/pricing** — 3 subagents במקביל.
7. **DO CHECKS** — ביקורת שיטתית, תוקן פגם טוקני `-dim` חסרים ב-home.

---

## 9. מצב אימות נוכחי (מאומת חי)

- ✅ עוגן רגרסיה: 14 ממצאים בדוגמה הבעייתית.
- ✅ קישורים חוצי-דפים: אפס שבורים.
- ✅ מובייל 375px: אפס גלישה אופקית.
- ✅ עברית גלויה: 0 בכל הדפים.
- ✅ קונסול: נקי.
- ✅ doctype/קורפציה: תקין בכל הקבצים.
- ✅ 45 כללים עקבי בכל האתר.

---

## 10. לקחים קריטיים (למי שממשיך)

1. **‏45 כללים, לא 44/41/38.** תמיד אמת מול המנוע החי (`grep` על rule IDs ב-index.html) — המשתמש מחליף קבצים מ-Claude Design בלי הודעה.
2. **⚠️ קורפציה:** `pricing.html` הושחת פעם (כל `<`→`m`) — כנראה כתיבת hook מקבילה בזמן PowerShell `WriteAllText`. **לקבצי HTML: השתמש בכלי Edit, לא PowerShell WriteAllText.** תמיד אמת `<!DOCTYPE` אחרי כתיבה.
3. **‏delegate גלובלי** ל-`tr[role="button"]` (Enter/Space) קיים ב-index — אל תוסיף handler מקומי לאקטיבציה.
4. **`serve` בלי `-s`** — ה-flag מסתיר 404 (fallback), הסתיר את animations.jsx החסר.
5. **חלונית ה-preview לא יציבה** — screenshot/navigate נתקעים; אמת דרך JS/סטטי כשצריך.
6. **ביקור ראשון** (בלי פרופיל ב-localStorage) מציג את ה-splash בתוך `index.html`. אין הפניה ל-home — `index.html` לא מפנה ל-`home.html` בשום מקום; ההפניה היחידה היא Sign out → `login.html`.

---

## 11. סבב 2026-07-18 — Truth pass + עוגני רגרסיה + OG

- **טענות bilingual שקריות הוסרו** (המוצר אנגלית-בלבד): home statband "2 languages" → "19 candlestick patterns"; home pricing-card "bilingual UI" → "share links"; home FAQ → תשובה כנה "Not yet"; docs טבלת Free/Pro "Bilingual UI" → "Shareable check links".
- **Piney נבדק — עובד** (בוט FAQ מקומי אמיתי: KB, chips, fallback). לא נגענו.
- **`tests/regression.mjs` נוסף** — ראה §3.1. תפס בעצמו את ה-leftover ב-docs.
- **OG + Twitter cards** נוספו לכל 6 הדפים (היו 0); demo.html קיבל גם description + favicon שחסרו.
- **`.claude/launch.json` נוצר** — שרת "pinecheck", ‏`npx serve site -l 3000`.
- ממצאי impeccable hook (gradient-text, spring easing, side-tab) סווגו מכוונים לפי §5 — לא שונו.
- **מנוע הורחב ל-44 כללים** (S24 השוואת ==na, S25 קריאות v5 ללא namespace, S26 plot ב-scope מקומי). כל 74 אזכורי "41" באתר עודכנו ל-44; קטלוג docs עודכן (S0–S26); עוגן buggy נשאר 14 (הכללים החדשים לא יורים עליו). regression.mjs מצפה ל-44 ומתייחס ל-"41 checks" כספירה ישנה.
- **⚠️ תגלית: §3.5 Coverage מיושן** — טאב Coverage לא קיים באפליקציה החיה (0 rule-cards, אין כפתור More); יש טאב **Performance** לא-מתועד. טאבים בפועל: Check/Tester/Chart/Performance/Patterns/Library. CSS של coverage נותר יתום. קטלוג הכללים המלא חי ב-docs.html#checks.
- **Push היה חסום בסבב הזה** — לא היה remote מוגדר (אבד במעבר מ-OneDrive). נפתר ב-2026-11-13, ראה §7.

## 11b. סבב 2026-11-11 — קריאה מלאה של הקוד + 4 תיקונים

- **S2 תוקן** — הכלל חיפש `//@version` ב-`maskedFull`, שבו הערות כבר ממוסכות, ולכן לא ירה אף פעם (43 כללים פעילים בפועל, לא 44). עכשיו סופר שורות גולמיות שמתחילות בתג. עוגן 14 לא השתנה.
- **docs.html** — כרטיס Syntax הציג 24 (שארית מספירת 41); תוקן ל-27 (S0–S26).
- **pricing.html** — "Bilingual EN/HE" ברשימת Free הוחלף ב-"Shareable check links" (המוצר אנגלית-בלבד).
- **regression.mjs** — שלוש בדיקות חדשות שנכשלו לפני התיקונים: S2 יורה (ולא יורה על תג בתוך מחרוזת), כרטיסי docs מול ספירת המנוע, ו-"Bilingual EN/HE".
- **המסמך הזה** — §2 (מספרי שורות), §3 (topbar, 6 טאבים, Performance במקום Coverage), §4 (44), §10 (אין הפניה ל-home).
- **חשדות פתוחים מקריאת הקוד, לא אומתו בהרצה:** memo של קריאות בפרשן מתעלם מאיטרציות לולאה (~4259); כללי `strategy.exit` לא נמחקים בסגירת פוזיציה; S20/S24 כפולים על `== na`; חותמות זמן של נתוני הדמו נגזרות מ-`Date.now()`; `buildReportText` ו-`fmtDate` מפיקים עברית; React/ReactDOM/Babel נטענים מ-unpkg בכל כניסה עבור פאנל Tweaks שלא מוצג.

## 11c. סבב 2026-11-13 — שלב 2: ניווט ו-Labs

Spec: `docs/superpowers/specs/2026-11-13-nav-and-labs-design.md`. תוכנית: `docs/superpowers/plans/2026-11-13-nav-and-labs.md`.

- **ניווט** — Reality ראשון וברירת המחדל; Tester, Chart ו-Patterns מאחורי כפתור Labs. בראש כל פאנל Labs: "Labs: PineCheck's own approximation of your script, not TradingView's results."
- **Reality** — בחירה ידנית של אזור זמן לא נדרסת בזיהוי חוזר (`state.offsetManual` ב-`gap/ui.js`); במצב entries-only סלוט היפוך מצפה להתראה אחת (`match.expected`); `ghostExits` מוצג בכרטיס Ghost signals ובסיכום המועתק.
- **בדיקות** — `tests/gap.test.mjs` 45 בדיקות (היו 32); `tests/regression.mjs` קיבל מקטע "Navigation and Labs".
- **תיקוני הסקירה העצמאית** — (1) כפתור Labs נעוץ (`position:sticky`) בקצה הסרגל כשהסרגל לא נכנס ברוחב (`.topnav.is-clipped`, נקבע ב-`moveDockIndicator`), ומצייר לעצמו את סימון הפעיל; האינדיקטור מחשב מיקום עם `scrollLeft`. (2) בטלפון (עד 700px) הכיתוב בצ'יפ הפרופיל מוסתר ויזואלית ונשאר רק האווטאר, כך שב-375px נראים Reality, Check, Performance ו-Labs. (3) `ghostExits` נספר באותות (slots בלי כניסה), לא בעסקאות, ולכן לא יעלה על `ghost`. (4) מאזין הלחיצה-בחוץ של תפריט Labs בשלב capture, כי צ'יפ הפרופיל עוצר propagation.
- **סבב ממצאים קטנים (2026-11-14)** — `aria-label` לכל כפתורי הסרגל; קישור `#code=` פגום נפתח על Check עם הערה `#shareLinkNote`; Enter/רווח על Labs פותחים דרך click (`e.detail === 0` מעביר פוקוס לפריט הראשון), כך ש-keyup של רווח ב-Firefox לא מפעיל את Tester; `docs.html` מפנה ל-Tester "(under Labs)"; `tests/regression.mjs` מקטע [7] (שורת Labs פעם אחת לכל פאנל Labs, הכפתור הפעיל בטעינה תואם לפאנל הגלוי, מיקום `activateTab` בטוען הקישור, חיווט אזור הזמן הידני ב-`ui.js`).
- **ידוע ולא טופל** — ב-375px Library נראה רק בגלילה אופקית של הסרגל; ברוחב 701–999px הסרגל עדיין נגלל (Labs נעוץ ונראה). אזור הזמן הידני ב-`site/gap/ui.js` מכוסה רק בעוגני טקסט, לא בבדיקה התנהגותית. Firefox עצמו לא נבדק. `npm test` נכשל ב-Git Bash במחשב הזה בגלל npm עצמו; להריץ את שתי הפקודות ישירות.

## 11d. סבב 2026-11-16/17 — שלב 4: דוח Reality v2

Roadmap: `docs/superpowers/specs/2026-11-15-next-stages-roadmap.md`. Spec: `docs/superpowers/specs/2026-11-15-reality-report-v2-design.md`. תוכנית: `docs/superpowers/plans/2026-11-16-reality-report-v2.md`. ענף `feature/reality-report-v2`.

- **מודולים חדשים (טהורים, נבדקים ב-Node):** `site/gap/timeline.js` (`timelineMarks`, `statusCounts`) ו-`site/gap/store.js` (`serializeReport`, `parseReport`, `listReports`, `deleteReport`; מפתח `pine-reports:<ISO savedAt>`, תקרה 1,000,000 תווים לדוח).
- **ציר זמן** מעל הטבלה (SVG, נתיב Backtest ונתיב Live; לחיצה על סימון קופצת לשורה ומאפסת סינון). לעכבר בלבד בהחלטת הבעלים; הטבלה היא מסלול המקלדת.
- **ספירות על הסינון** ("Ghost 2"), כפתור ריק מושבת, רקע צבוע לשורות ghost/phantom/duplicate, pill בעמודת הסטטוס.
- **הדבקת סקריפט מ-Reality** כשהעורך ריק (`#gapPaste`): כותב ל-`#codeInput` ומרענן רק את בלוק הסיבות.
- **שמירת דוחות**: "Save report" שומר את שני ה-CSV וההגדרות; בספרייה מקטע `#libReports`; "Open" מריץ את אותו מסלול כמו גרירת קבצים (כולל מיפוי עמודות ידני). אין תקרה בתוכנית החינמית (החלטת בעלים).
- **הדפסה**: "Print report" ובלוק `@media print` שחל רק כשטאב Reality פתוח (`html:has(#panel-reality:not([hidden]))`), כך שהדפסת טאבים אחרים לא השתנתה.
- **בדיקות:** `tests/gap.test.mjs` 55 (היו 45); `tests/regression.mjs` מקטע [8] "Reality report v2".
- **ידוע ולא טופל (minors מהסקירה):** Ctrl+P מדפיס בלי שורת "Generated"; `Math.min/max` עם spread בציר הזמן (בעיה רק מעל ~65 אלף סימונים); רשומה שנערכה ידנית יכולה להיעצר באמצע פתיחה; הודעת "Storage full" גם כשהאחסון חסום; דוחות גדולים חולקים את מכסת ה-localStorage עם סקריפטים; בכרטיסי הדוחות אין aria-label לכל דוח ואין אישור למחיקה. ההדפסה נבדקה בהחלפת ה-media ל-screen, לא בתצוגת הדפסה אמיתית. RG-6 (קובצי ייצוא אמיתיים) ממתין לקבצים מהבעלים.

## 11e. סבב 2026-11-17/19 — שלב 5: UX של האפליקציה

Spec ותוכנית: `docs/superpowers/specs/2026-11-17-stage5-app-ux-design.md`. ענף `feature/stage5-app-ux`. UX-3 (תמונת שיתוף) ודפי השיווק עברו לסשן נפרד (`site-design`, ענף `design-site-upgrade`), שצריך להתמזג אחרי הענף הזה כי הדפים שלו טוענים את `config.js`.

- **UX-4:** הכפתור בסרגל אומר "Pricing" (לא "Upgrade to Pro"), עם `aria-label` בכל מצב; כתובת רשימת ההמתנה במקום אחד: `site/config.js` (`window.PC_CONFIG.waitlistUrl`), ש-`GAP_WAITLIST_URL` ב-`gap/ui.js` קורא ממנו. כשהיא מוגדרת הכפתור הופך ל-"Join waitlist" עם קישור ישיר. מצב דמו Pro: התווית ב-`.pro-label` כדי שכללי הרוחב יסתירו אותה.
- **UX-1/UX-2:** שורת `@media (max-width:999px)` (תוויות הטאבים נשארות; שם המותג, תווית Pricing וטקסט הצ'יפ מוסתרים), כלל הטלפון מצמצם מרווחים ומסתיר מפרידים, ושלב `@media (max-width:374px)` לטלפונים של 360px. נמדד ב-Chrome headless: הסרגל לא נגלל ב-344, 360, 375, 701, 768, 900, 999, 1000px (כולל מצב דמו Pro).
- **UX-5:** טבעת פוקוס אחת גם ל-select, summary, קישורים ו-tabindex; `.flyout-menu` סגור הוא `visibility:hidden` (לא נגיש ב-Tab), ו-Escape מחזיר פוקוס לכפתור; `--text-faint #939F97`, `--error #EA7770` (WCAG AA 4.5:1 על פאנל, כרטיס ואזור גרירה; בדיקה מחשבת את היחסים); צבעי הדפסה כהים יותר. 140 לחיצות Tab אמיתיות ב-Reality/Check/Library — לכל עצירה טבעת גלויה.
- **UX-6:** ספריית הגרפים עברה ל-`site/vendor/lightweight-charts-5.2.0.js` (עם הרישיון); `ensureCharts()` טוען פעם אחת, `chartsLater(retry, panelId)` מחכה שהפאנל יוצג אם הוא מוסתר, ופתיחת תפריט Labs טוענת מראש. `index.html` ירד מ-645KB ל-451KB. Reality לא מבקש את הקובץ; Chart/Tester/Patterns מציירים אחרי בקשה אחת; קובץ חסום מציג את הודעת השגיאה.
- **בדיקות:** `tests/regression.mjs` מקטע [9] "Stage 5: app UX"; `tests/gap.test.mjs` 55.
- **כלי בדיקה:** `cdp.mjs` בתיקיית ה-scratchpad — מריץ Chrome headless דרך DevTools Protocol (WebSocket מובנה של Node 24) למדידות רוחב, לחיצות Tab ובקשות רשת, כשחלונית הדפדפן לא זמינה.
- **ידוע ולא טופל:** ב-320px הסרגל עדיין נגלל (Labs נעוץ כגיבוי); עוגני ה-regression של הגרפים סופרים בדיוק 4 צרכנים; ההחלטה על "$12/mo" בדפי השיווק פתוחה.

## 11f. סבב 2026-11-22/24 — שלב 6: Reality, חמשת הפיצ'רים הבאים

Spec ורשימת משימות: `docs/superpowers/specs/2026-11-22-stage6-reality-next-design.md` (פסיקות R-1..R-10). ענף `feature/stage6-reality-next`. מקור הרעיונות: `docs/superpowers/specs/2026-11-19-feature-ideas.md`.

- **סיבות לפי סימפטום (`b7e7c90`):** `SYMPTOM_RULES`, `CAN_EXPLAIN` (משפט אחד לכל זוג סימפטום-כלל, תמיד "can/may"), `selectCauses(report, findings, model)`. `scriptModel(code)` ב-`index.html` קורא את `strategy()`: באסטרטגיה שמחשבת פעם בסגירת נר (`calc_on_every_tick` ו-`calc_on_order_fills` כבויים) הכללים R2/A2/A4/R6 עוברים לבלוק "set aside" עם הערת R-6. ערך לא-ליטרלי = `null` = אין פטור. רמז "My alert fires on entries only" כשכל ה-ghosts הם יציאות.
- **אזור גרירה אחד (`1562b23`):** `site/gap/classify.js` (`classifyCsv` לפי הכותרות, `routeFiles`); גרירה לכל מקום בפאנל, עד שני קבצים, כל קובץ לחריץ שלו; `#gapRouteNote` אומר מה קרה; `<details class="gap-export">` עם שני צעדי הייצוא מ-`docs.html#reality`.
- **הדוח לדוגמה כמסך ראשון (`c2fd36c`):** מבקר חדש מקבל את הדוגמה פעם אחת (`pc.seenSample`, בתוך try/catch); `#sample` תמיד; `#code=`/`#sample`/`#gap` מדלגים על ה-splash בלי לשמור פרופיל; קישור `#code=` מריץ את הבדיקה לבד; באנר "Sample data…".
- **רשימת העסקאות האמיתית ב-Performance (`1c1f182`):** `tradeStats(trades, status)` ב-`report.js` (כל העסקאות מול "בלי עסקאות ghost", לפי סטטוס הכניסה; עסקה בשווי 0 נספרת כהפסד 0 כדי ש-expectancy = ממוצע ה-P&L). "Check this edge" ממלא את 4 השדות, מציג `#perfReal` עם שתי עמודות והסתייגות, ומזין את Monte Carlo (סכום, או אחוז מ-"Starting capital" אופציונלי; נעול מתחת ל-10). הקלדה ידנית או מילוי מ-Strategy Tester מנתקים את המקור. קובץ בלי הפסד או בלי רווח לא מריץ את בדיקת האיזון ואומר למה.
- **הודעות וכיוון (`5a84c5f`):** `site/gap/payload.js` (`parsePayload`, `expectedActions`, `alertAction`, `suggestDirection`, `auditPayloads`); `slot.sides`; `parseAlerts().hasMessage`. בלוק "Alert messages" על ההתראות שנבחרו בלבד, עם ממפה (מפתח, ערך buy, ערך sell) שמוצע ולא מוחל עד "Check direction" (הדוגמה מאשרת את המיפוי שלה, R-5). שורה `wrong-side` נשארת matched במדדים ובפסק (R-4), עם כרטיס, צ'יפ, צבע וציון בפסק. צד לא ידוע בשורה כלשהי של הנר = לא נשפט. דוחות שמורים שומרים `direction`; ישנים נפתחים כ"לא נבדק".
- **תיקון שנמצא בדרך (`c50b995`):** מספרי השורות ונקודות הבעיה בעורך של Check זזו שורה נוספת בכל שורה (`\n` אחרי span בלוקי בתוך `white-space:pre`). נמדד מיושר בטווח 1px ב-1280 וב-375.
- **בדיקות:** `tests/gap.test.mjs` 95 (היו 68); `tests/regression.mjs` מקטע [10] "Stage 6: Reality next". Fixture חדש: `tests/fixtures/gap/alerts-flipped.csv`.
- **אימות בדפדפן (Chrome headless, `cdp.mjs`, 1280 ו-375):** כל שורות הקבלה של ה-spec, כולל `#sample` (Severe gap, 76.9%, 2 ghosts, Ghost P&L 200.00, בלי splash), `#code=` אצל מבקר חדש (Check מקדימה, ממצאים בלי לחיצה, הדוגמה לא גונבת את הטאב), גרירה הפוכה, קובץ לא מזוהה, וקובץ עם פעולה הפוכה אחת (שורת wrong-side אחת). בלי שגיאות בדף.
- **סקירה אדברסרית (Workflow, 4 עדשות + מפריך לכל עדשה, 8 סוכנים):** 30 ממצאים אושרו, 3 הופרכו; אחרי איחוד כ-18 בעיות נפרדות. תוקנו ב-`8b73222` (לוגיקה) וב-`88c0e4a` (UI), כל אחת עם בדיקה שנכשלה קודם. העיקריות: קבוצת הסיבות A3/A6 ("not JSON") לא יכלה להופיע (`invalidJson` לא חושב); בדיקת כיוון שלא שפטה כלום הציגה "Wrong side 0" ומשפט שנקרא כהצלחה, והמיפוי שרד החלפת התראות (עכשיו `directionJudged`, `wrongSide = null` כשלא נשפט כלום, איפוס בהחלפת בחירה, סירוב לערכים שאף הודעה לא שולחת); R5 הוצע כסיבה לסקריפט Heikin-Ashi (`scriptModel().haOnly`); `scriptModel` לא ספר מחרוזות כארגומנט מיקומי. ועוד: "every trade is a win" עם עסקאות איזון, הודעות ריקות שנקראו "plain text", תיקו בטיקרים, צבע wrong-side זהה לירוק המותג (עכשיו `--wrong` סגול, עם ערך הדפסה), צ'יפ וערכים נחתכים ב-375, פוקוס שאבד אחרי Check direction, `#gapRouteNote` שהיה מוסתר ולכן לא הוקרא, מצב entries-only בנר משותף, ערכים קטנים שעוגלו ל-0.
- **תיעוד (ענף `docs/stage6-reality`):** `docs.html` מתאר עכשיו את הגרירה לכל הטאב והזיהוי לפי כותרות, הדוח לדוגמה בביקור ראשון ו-`#sample`, הסיבות לפי תצפית עם הערת סגירת הנר והרמז ל-entries only, Wrong side, בלוק Alert messages ו-Check direction, Check this edge עם שתי העמודות וההסתייגות, מקור ה-Monte Carlo ו-Starting capital, וקישור שיתוף שמריץ את הבדיקה. עוגן ב-[10] בודק 13 שורות כאלה.
- **פסיקות בסבב הזה:** נר שאחת משורותיו בלי long/short לא נשפט בכלל (תמונה חלקית הייתה מסמנת התראה נכונה כשגויה). שני קבצים לא מזוהים על אותו חריץ עדיין לא נטענים (אי אפשר להבדיל ביניהם); רק ההודעה תוקנה. בגרירה רגילה, סדר העסקאות למשיכה הוא לפי מספר עסקה, והשורה אומרת זאת.
- **ידוע ולא טופל:** עסקה פתוחה (שורת Exit עם Signal "Open" ו-P&L לא ממומש) נספרת כסגורה ב-Check this edge; לא תוקן כי אין קובץ ייצוא אמיתי שמראה מה TradingView כותב (ממתין ל-O-2). קישור `#code=` אצל מבקר חדש "מבזבז" את הדוגמה האוטומטית (תואם ל-spec).

## 11g. סבב 2026-11-25 — שלב 7: עומק ב-Reality

Spec ורשימת משימות: `docs/superpowers/specs/2026-11-25-stage7-reality-depth-design.md` (פסיקות R7-1..R7-18; נחקר מול דפי TradingView והקוד ע"י 4 חוקרים ונבדק ע"י 3 מבקרים לפני שנכתב קוד). ענף `feature/stage7-reality-depth`.

- **התפלגות עיכובים (`e0414ca`):** `delayStats` (nearest-rank כדי ש-"9 in 10 within X" יהיה נכון מילולית; p90 מ-10 אותות, p99 מ-100), `fmtDelay`, `delaySub`, `delayNotes` ב-`report.js`. עיכוב שלילי נשמר עם סימן ומשנה את הניסוח לערכים מסומנים. הכרטיס, הערות מתחת לכרטיסים, עמודת הטבלה ושורת סיכום.
- **תזכורת ייצוא והערת 100 ההפעלות (`b96c5a5`):** `site/gap/limits.js` (30 יום, 100 לכל התראה, ניקוי ב-21:00 UTC; קבוצה = שם+טיקר), `liveWindow` (חלון החיים מתחיל בהפעלה הוותיקה ששרדה של התראה שנחתכה; בדוגמה עם 3 שורות חתוכות זה מוריד 2 ghosts ו-phantom מזויפים), `truncationNotes`; `site/gap/reminder.js` (המוקדם מבין ניקוי השמירה לבין קצב ההתראה העמוסה, "around/probably" רק להערכה, קובץ `.ics` RFC 5545 בדפדפן עם תאריכים וטקסט כללי בלבד). אין תזכורת בדוגמה. הסיבה "The log was truncated" הוסרה; שורת רשימת ההמתנה תוקנה.
- **R9 (`1858a1f`):** `request.security` על טיים־פריים אחר, lookahead כבוי, ביטוי בלי `[1]` מילולי — אזהרה מותנית ("if this timeframe is higher than the chart"). קורא ארגומנטים לפי שם או מיקום; מדלג על lookahead_on (R1), gaps_on, ערכים משתנים, הטיים־פריים של הגרף, פרמטר או משתנה שהוקצה מחדש. הדוגמה הבאגית נשארת 14. ב-Reality R9 לא נחשב סיבה כשהטיים־פריים שלו לא גבוה מגודל הנר (`tfSec`). כל "44" באתר → 45 (כ-70 מחרוזות), שורת R9 ב-docs, דגל Edge אומר "can differ from live".
- **שיתוף דוח כקישור (`9cdf279`, `d4767e9`, `097b065`):** קודם `reportHtml` פוצל לחלקים וכל ערך משורה עובר `esc()`/`Number()` (לפני כן `kind`/`status`/`tradeNos` נכנסו ל-HTML כמו שהם). `site/gap/share.js` טהור: הסתרה בבניית הקישור (שמות, סכומי P&L, תאריכים ואזור זמן מוסתרים כברירת מחדל), deflate-raw עם נפילה ל-JSON, תקרה 8,000 תווים, inflate בזרם שנחתך ב-200,000 בתים, סכמה סגורה עם טבלאות null-prototype, חישוב מחדש של כל מספר מהשורות כולל הפסק, אין דגל sample. `#snap=` מדלג על ה-splash, לא טוען דוגמה ולא נוגע ב-`pc.seenSample`, מוצג ב-`#gapSnap` עם כותרת "computed in the sender's browser and was not verified by PineCheck"; token + AbortController מבטלים פענוח ישן. פסקת פרטיות ב-docs.
- **בדיקות:** `tests/gap.test.mjs` 142 (היו 95); `tests/regression.mjs` מקטע [11] "Stage 7: Reality depth"; [1] מצפה ל-45, [3] תופס כל צורה של 44, [4] סופר שורת כלל לכל כלל ב-docs. Fixture חדש: `tests/fixtures/gap/alerts-truncated.csv`.
- **אימות בדפדפן (Chrome headless, 1280 ו-375):** כרטיס העיכוב בדוגמה; תזכורת עם כפתור וקובץ על קבצים עדכניים, הערת החיתוך על קובץ של 100 הפעלות; R9 ב-Check ו-45 בכל הדפים; קישור שיתוף מהדוגמה (399 תווים, ה-URL של השולח לא השתנה, `#code=` לא דולף), קישור עם שם `<img onerror>` מוצג כטקסט בלי `<img>`, קישור פגום, סגירה, גרירת קובץ בזמן פענוח, הסתרה ברירת מחדל בלי "UTC" בכלל. בלי שגיאות בדף.
- **סקירה אדברסרית (Workflow, 4 עדשות + מפריך לכל עדשה, 8 סוכנים):** 27 אושרו, 4 הופרכו; אחרי איחוד 14 בעיות, כולן תוקנו עם בדיקה שנכשלה קודם. העיקריות: R9 פספס `close > close[1]` ו-`close + close[1]` וסימן ביטויים שקוראים רק נרות סגורים (`ta.sma(close,5)[1] * 2`) — `isOffsetExpr` נכתב מחדש: כל סדרה מובנית חייבת לשבת תחת offset, ישירות או בתוך קריאה/סוגריים מוסטים (כולל הניב של `barstate.isrealtime`); קישור עם שמות גלויים נשא את עמודת Ticker דרך התראות חתוכות (עכשיו שם בלבד); שם בקישור יכול היה לסגור את המירכאות ולהוסיף משפט "Verified by PineCheck" (עכשיו כל שם ב-chip נפרד); שיתוף נכשל לקובץ מסודר מהחדש לישן עם נר היפוך (מספרי עסקה ממוינים). ועוד: "1 h 60 min", "That is today" כשהמועד מחר (עכשיו לפי לוח UTC: today/tomorrow), תזכורת שעקבה אחרי ההתראה עם הכי הרבה הפעלות ולא זו שמגיעה ל-100 ראשונה, "in around N days" שנספר מההפעלה האחרונה, "chose to show P&L" כשאין P&L, תיבת שגיאה שנשארה אחרי קישור פגום, R9 שהחליף פרמטר של פונקציה בערך גלובלי, הערה אחרי ליטרל, `defval` בשם לא ראשון, התראה בלי שם, ותווים בלתי נראים נוספים בשמות.
- **פסיקות בסבב הסקירה (סטייה מה-spec):** התזכורת עוקבת אחרי ההתראה שתגיע ל-100 הפעלות ראשונה, לא אחרי זו עם הכי הרבה (R7-5 אמר "busiest") — אחרת התזכורת מאחרת. ל-R9 על `input.timeframe` אין `tfSec` (ה-spec נתן את ברירת המחדל) — ברירת המחדל לא אומרת מה נבחר בגרף, ואחרת R9 נזרק בטעות מהסיבות. `capped` בקישור נושא שם בלבד, בלי טיקר (ה-spec עצמו אסר את עמודת Ticker).
- **ידוע ולא טופל:** עסקה פתוחה עדיין נספרת כסגורה (O-2). ההתנהגות של יבוא `.ics` ביומנים שונים (התראה, iOS) לא נבדקה. R9 לא שופט משתנים של המשתמש שמחזיקים ערך מתפתח (`myMa + myMa[1]`) — מוותר במקום לטעון טענה לא נכונה.

## 11h. סבב 2026-11-26 — שלב 8, חלק A: אפליקציה מותקנת

Spec ורשימת משימות: `docs/superpowers/specs/2026-11-26-stage8-app-and-live-capture-design.md` (פסיקות R8-1..R8-17, שערי בעלים P-0..P-5). זו גרסה שנייה: קורא עצמאי מצא בראשונה 19 בעיות (4 חמורות, כולן בחלק B), והשינוי הגדול הוא R8-3 — שרת הלכידה יהיה **שירות Railway נפרד**, והשירות של האתר ו-`npx serve` לא משתנים. הבעלים אישר 2026-11-26 ("מאשר הכל": חלקים A ו-B, כלומר גם P-0). ענף `feature/stage8-app-and-capture`. **מוזג ונדחף ב-2026-11-26 (`97cbafb`), באישור הבעלים, ונבדק חי:** הפריסה עלתה תוך פחות מדקה; `/sw.js`, `/manifest.webmanifest` (כ-`application/manifest+json`) וארבעת האייקונים עונים 200, והכתובות הקיימות עונות כמו קודם; ב-Chrome headless מול האתר החי (11 בדיקות) ה-worker מותקן ושולט בביקור הראשון, שומר 18 קבצים, Chrome קורא את המניפסט בלי שגיאות ומציע התקנה, קישור `.html` מגיע לדף שלו, `#sample` מציג את דוח הדוגמה, "Install app" מופיע ב-375, וה-hosts היחידים הם האתר ו-Google Fonts. אופליין לא נבדק מול האתר החי (נבדק מקומית בלבד).

- **מה נבנה (`6f9ac59`, ותיקוני הסקירה ב-commit שאחריו):** `site/manifest.webmanifest` (`id` "/", standalone, בלי privacy claim) וארבעה אייקונים ב-`site/icons/` שצוירו מהסמל הקיים (192, 512, maskable 512, apple-touch 180). `site/sw.js`, network-first: באונליין כל קובץ מגיע מהשרת עם `cache: 'no-cache'` וכל תשובה מוחזרת כמו שהיא (404 נשאר 404, redirect עובר כמו שהוא); רק 200 מסוג `basic` שלא עבר redirect נשמר, לפי path בלי query. באופליין: העותק השמור, ואז הצורה הנקייה של הכתובת (`/docs.html` → `/docs`, `/index` → `/`), ולדף שלא נשמר — הודעה קצרה ("PineCheck is offline. This page was not saved on this device."), לא האפליקציה. חריגה בתוך ה-handler נופלת ל-fetch רגיל. ב-install נשמרים 18 קבצי ה-shell (`/`, `config.js`, המניפסט, 14 המודולים של `gap/`, ספריית הגרפים) ואז `skipWaiting`; ב-activate נמחקים רק מטמונים ישנים של PineCheck ואז `clients.claim`. הרישום רק מ-`index.html` ורק ב-http(s). "Install app" בתפריט הפרופיל: מוסתר עד `beforeinstallprompt`, מציג prompt פעם אחת, מוסתר אחרי `appinstalled`. סעיף `#install` ב-docs.
- **בדיקות:** `tests/sw.test.mjs` חדש, 21 בדיקות אחרי הסקירה — ה-worker נטען ל-`vm` עם מטמון ורשת מזויפים, כולל בדיקה שרשימת ה-shell שווה לגרף ה-imports של `gap/ui.js`. `tests/regression.mjs` מקטע [12]. `npm test` מריץ גם את הקובץ החדש. סה"כ: עוגני הרגרסיה, 142 + 21.
- **אימות בדפדפן (Chrome headless מול `npx serve` על עותק של האתר, 31 בדיקות אחרי הסקירה, 1280 ו-375):** ה-worker מותקן ושולט כבר בביקור הראשון; Chrome קורא את המניפסט בלי שגיאות, לא מדווח שגיאות installability ויורה `beforeinstallprompt` אמיתי; קישור `.html` עדיין מגיע לדף שלו; `#sample`, `#snap=`, `#code=` עובדים באונליין וכשהשרת כבוי; `/docs` ו-`/docs.html` (אחרי ביקור אחד) נפתחים באופליין; `/pricing` (שלא נפתח) מציג את הודעת האופליין ולא את האפליקציה; אחרי הפעלה מחדש קובץ שהשתנה מוגש טרי וקובץ שנמחק עונה 404 למרות שעותק ישן שמור; ה-hosts היחידים הם האתר ו-Google Fonts.
- **לקח לסביבת הבדיקה:** פרופיל Chrome בתוך ה-scratchpad העמוק עובר את MAX_PATH של Windows (260 תווים), Cache Storage נכשל עם "Entry already exists" וה-worker לא מותקן. מריצים עם `--user-data-dir` קצר (`os.tmpdir()`), לא בתוך ה-scratchpad.
- **סקירה (מבקר עצמאי אחד; קרא גם את מקור WebKit ו-Gecko):** אין ממצא קריטי, 4 חשובים ו-9 קטנים. תוקנו, כל אחד עם בדיקה או עוגן שנכשלו קודם: (1) הוראות ההתקנה ב-docs נכשלות מתוך דף המדריך עצמו, כי רק האפליקציה מקשרת את המניפסט — נוסף "Open the app first". (2) משפטי האופליין לא היו נכונים מילולית: העותק נשמר "for as long as the browser keeps it", Safari מוחק אותו אחרי שבעה ימי שימוש בלי ביקור אלא אם האפליקציה על מסך הבית, כל קובץ "checked against" השרת (304 הוא לא "comes from"), והעותק משמש "only when the server cannot be reached". (3) מתכון ה-kill switch היה חסר: עכשיו `docs/recovery/sw-kill-switch.js` מלא (skipWaiting, מחיקת המטמונים, unregister, טעינה מחדש של הדפים הפתוחים; באותו push מוחקים את שורת ה-register; מחיקת `sw.js` לא מסירה worker מותקן). נבדק ב-`vm` וב-Chrome אמיתי עם ה-worker האמיתי מותקן. (4) הבדיקות לא נעלו את R8-7: נוספו בדיקות שדף נענה מהרשת גם כשיש עותק, ש-5xx מוחזר כמו שהוא, שהתקנה שנכשלה לא משתלטת, שכל נתיב ב-shell הוא קובץ קיים ושספריית הגרפים היא זו ש-`index.html` טוען, ושהכתיבה למטמון עוברת ב-`waitUntil`. בדיקת מוטציות: 12 מתוך 12 שבירות של `sw.js` נתפסות. ועוד: `preventDefault` על `beforeinstallprompt` רק כשתפריט הפרופיל זמין (מבקר בלי פרופיל שומר על ההצעה של הדפדפן); ניסוח Android ("Add to home screen", ואז "Install") ו-"Chrome, Edge or Safari"; `addAll` עם `no-cache` במקום `reload` (ביקור ראשון לא מוריד את האפליקציה פעמיים); `target="_top"` בהודעת האופליין; הרישום לא רץ בתוך frame ועטוף ב-try/catch; הפוקוס חוזר לכפתור התפריט אחרי "Install app"; `apple-mobile-web-app-title`.
- **ידוע ולא טופל:** לא נבדק על מכשיר אמיתי (Android, iPhone) ולא ב-Safari/Firefox; ב-iPhone מותקן לא נבדקו הדפסה והורדת ה-`.ics`, ואין status-bar style או תמונת פתיחה. טעינה שנקטעת מיד אחרי deploy יכולה להריץ, ולשמור לאופליין, `index.html` חדש עם מודולים ישנים מהמטמון עד הטעינה המלאה הבאה (לפני ה-worker הטאב פשוט נכשל). כל טעינה כותבת מחדש כ-0.6MB ל-Cache Storage גם כשלא השתנה דבר. ה-worker נרשם גם ב-localhost: אחרי `npm start` הדפדפן של הבעלים מחזיק אותו על הפורט הזה, וזה משפיע על פרויקטים אחרים שרצים שם. ההודעה "Reload the page and open the link again" (גרסת snapshot לא מוכרת) לא עוזרת באופליין; לא ניתנת להגעה היום. Android share-target, push, בקשת אחסון קבוע וחנויות אפליקציות נדחו (R8-17).

## 11i. סבב 2026-11-26/29 — שלב 8, חלק B: לכידה חיה (מוזג ופעיל)

אותו spec. נבנה בשני ענפים מעל חלק A: `feature/stage8-capture-server` (השרת לבד) ומעליו `feature/stage8-capture-client` (הלקוח). **מוזג ל-`main` ופעיל:** השרת מוזג ב-2026-11-28 (`3422fda`) ונפרס כשירות Railway שני (`pinecheck-capture`, P-1 נסגר); הלקוח וניסוחי הפרטיות המאושרים (P-3 נסגר) מוזגו ב-2026-11-29 (`464329c`, מעל `b0d8ef4`) עם `captureUrl` פעיל ב-`site/config.js` (`https://pinecheck-capture-production.up.railway.app`). בלוק "Live capture (beta)" זמין באתר החי, אך אינו שולח שום בקשה לשרת לפני שהמשתמש פותח אותו.

- **השרת (`6ef0037`, `dd7aae2`, `f162bea`):** `server/` בלי תלויות, Node 20.10 ומעלה (גרסה ישנה מתעלמת מ-`flush` והשרת מסרב לעלות עליה). `server.mjs` (HTTP), `store.mjs` (תיקייה לכל תיבה תחת `CAPTURE_DIR`, JSON Lines, תור לכל תיבה, רק SHA-256 של שני המזהים), `config.mjs` (כל התקרות), `limits.mjs`, `redact.mjs`. `POST /hook/:id` עונה 200 רק אחרי שהשורה נכתבה לדיסק, ו-503 כשאי אפשר לשמור (TradingView שולחת שוב אחרי 5xx). ההחלטה אם לקבל מתקבלת מהזיכרון לפני שהגוף נקרא (כתובת לא מוכרת, קצב, תקרה, 30 בטיפול). ה-API פתוח ב-CORS רק ל-origin של האתר; פתיחת תיבה דורשת את ה-Origin של האתר ו-`Content-Type: application/json`. היומן נושא ספירות וקודי שגיאה בלבד.
- **מה השרת רושם שפספס (R8-12):** heartbeat כל 10 שניות; עצירה ארוכה מ-5 שניות (הסף הורד מ-20 ב-2026-12-31, §11k), או heartbeat שמאחר ביותר מ-3 שניות, נרשמים כ-outage. סירובים נשמרים כחלונות `{reason, from, to, n}` (rate, cap, size, io), לא כטווח אחד מהראשון לאחרון.
- **שמירה ומחיקה:** אירוע מעל 90 יום לא מוגש לעולם (גם בין סריקות) ונמחק בסריקה יומית; תיבה שלא קיבלה אף התראה נמחקת אחרי 30 יום בלי פתיחה או קריאה, וגם תיבה בלי התראה ובלי קריאה 120 יום (יום חסד בשני הכללים). "Delete everything" מוחק את התיקייה מיד.
- **הלקוח (`07a23e4`, `06713b5`, `966803f`):** `site/gap/capture.js` (טהור: `eventsToCsv` עם כל שדה במירכאות וזמן מ-`timenow` כשהוא במרחק יום מההגעה, `hookTemplate`, `captureGaps`, `markUnrecorded`, כל הטקסטים), `site/gap/capture-client.js` (המודול היחיד ששולח בקשה: fetch אחד, לכתובת הלכידה בלבד, בלי cookie, בלי referrer ובלי קובץ), והבלוק "Live capture (beta)" ב-`ui.js`: הסכמה, קוד חיבור `pc1.<hookId>.<readKey>` שנשמר רק ב-localStorage, כתובת webhook, שלושה צעדים, הודעת ההתראה, ספירה, טעינה, כתובת חדשה ומחיקה (עם אישור כפול), הדבקת קוד במכשיר אחר. האחסון נקרא והשרת נשאל רק אחרי שהבלוק נפתח.
- **דוח מהתראות שנלכדו (B-4):** הן נכנסות לחריץ ה-Alerts כאותו טקסט CSV של קובץ. בשבילן: בלי כלל 100 ההפעלות, בלי תזכורת ייצוא, בלי שורת רשימת ההמתנה; החלון נמשך עד רגע הטעינה; אות בלי התראה שנופל בזמן שהשרת לא הקליט יוצא מההשוואה ומקבל הערה משלו במקום להיספר כ-"never fired"; שורות ה-log והגדרת העיכוב מנוסחות אחרת. דוח שמור נושא את זמני החסר, בלי מזהה או מפתח.
- **בדיקות:** `tests/server.test.mjs` 41 (HTTP אמיתי, תיקייה זמנית, שעון מוזרק, דיסק שאפשר לשבור), `tests/capture.test.mjs` 16, עוגני רגרסיה [13] ו-[14]. סה"כ 220 בדיקות יחידה. בדיקות מוטציה: 46 מתוך 46 שבירות של השרת נתפסות, ו-10 מתוך 10 שבירות של חיווט הלכידה ב-`ui.js` נתפסות בעוגנים (כולל "השרת נשאל לפני שהבלוק נפתח" ו-"404 מוחק את הקוד").
- **אימות בדפדפן (headless Chrome מול שרת לכידה מקומי עם שעון נשלט, 41 בדיקות, 1280 ו-375):** אין בקשה לשרת לפני פתיחת הבלוק; 12 התראות הדוגמה שנשלחו כ-webhook נותנות את דוח הדוגמה (Severe gap, 76.9%); בלי הערת 100, בלי תזכורת, בלי רשימת המתנה; רוח רפאים מנוסחת "brought no alert to PineCheck" ולא "never fired"; הודעה שהיא markup מוצגת כטקסט; כתובת חדשה הורגת את הישנה והבלוק מציג את הקוד החדש לשמירה; קוד מודבק פותח את אותה תיבה; **שרת שעונה 404 לא מוחק את הקוד** והתיבה חוזרת כשהשרת חוזר; מחיקה לא משאירה דבר; סגירת הבלוק מרוקנת אותו; שרת לא זמין נותן הודעה פשוטה; הפוקוס נשאר בבלוק. הגוף היחיד שנשלח לשרת הוא `{}`. שתי בדיקות הדפדפן נמצאות בריפו: `tests/browser/app-check.mjs` (חלק A, 31 בדיקות) ו-`tests/browser/capture-check.mjs`; הן דורשות Chrome ולא רצות ב-`npm test`. הן מפעילות את `serve` ישירות ממטמון ה-npx, כי `npx serve` לוקח עד כדקה לעלות.
- **ביקורת אבטחה של השרת (מבקר עצמאי, תקף תהליך אמיתי):** לא נמצאה דרך לקרוא או למחוק תיבה של אחר, ושום דבר לא הפיל את התהליך. 15 ממצאים, אף אחד לא קריטי; כולם תוקנו חוץ משורש הראשון. העיקריים: סירובים כחלונות; קבלה או סירוב לפני קריאת הגוף והסרת סודות רק אחרי קבלה; הסך היומי בטבלה משלו; קריאה בזמן "New address" כבר לא עונה 404; בהפעלה נמחקת רק תיקייה בלי meta ובלי התראות, ותיבה אחת פגומה לא עוצרת את השאר; `seq` וזמן ההתראה האחרונה נבנים מקובץ האירועים; append שנכשל נחתך חזרה; הגבלת קריאות; סגירת חיבורים איטיים בזמן.
- **ביקורת עצמאית על קוד הלקוח:** 14 ממצאים, אף אחד לא קריטי; תוקנו. העיקריים: (1) 404 מהשרת מחק את הקוד השמור בדפדפן, גם כשהתקלה אצלנו (תיבה שדולגה בהפעלה, volume לא מחובר) — עכשיו הקוד נשמר ורק "Forget this code" מוחק אותו, ו-"Deleted" נאמר רק אחרי 204. (2) "never fired" נטען על התראות שנלכדו, כשכל מה שידוע הוא שלא הגיעה התראה — נוסח מחדש, עם הערה על כתובת ישנה או משלוח שנכשל והפניה לעמודת Webhook status. (3) תיבה ריקה נמחקה אחרי 7 ימים גם כשהמשתמש נכנס אליה — עכשיו 30 יום, קריאה נחשבת שימוש, ויום חסד בשני כללי המחיקה כדי שלא נמחק לפני מה שכתוב. (4) לכל ההתראות אותו שם ברירת מחדל — נוספה הנחיה לתת לכל התראה שם משלה. (5) "New address" משנה גם את הקוד — הבלוק מציג את הקוד החדש ואומר לשמור אותו. (6) נגישות: שורת הסטטוס היא אלמנט קבוע (live region) והפוקוס מוחזר אחרי בנייה מחדש. ועוד: מגבלת 15 שניות לבקשה, תשובה מאוחרת לא דורסת את מה שהמשתמש טען בינתיים, דוח לכידה לא מוצע כקישור snapshot, דוח עם יותר מ-500 חסרים לא נשמר בשקט, והעוגנים שמגנים על "שום בקשה לפני פתיחה" נבדקו במוטציות.
- **ידוע ולא טופל:** בלי חשבונות, מי שנחוש יכול לתפוס את כל 300 התיבות (5 ביום לכתובת, כל אחת נשמרת בחיים עם משלוח אחד וקריאה אחת); היומן אומר מתי פתיחה נדחית. תיבה שה-meta שלה לא קריא מדולגת בהפעלה והכתובת שלה עונה 404 עד תיקון ידני. לולאת קריסות שכל מחזור בה קצר מ-5 שניות לא נרשמת (הסף הורד מ-20 ב-2026-12-31, §11k). דוח מהתראות שנלכדו לא ניתן לשיתוף כקישור `#snap=` (הקישור לא יכול לשאת את הערות החסר). הקוד מכיל את כתובת ה-webhook, ולכן קוד שנשמר לפני "New address" מציג כתובת מתה; נשקל ולא אומץ עדיין: שהשרת יחזיר את הכתובת הנוכחית למחזיק מפתח הקריאה. הכול נבנה לפי הפורמט ש-TradingView מפרסמת ולא נבדק מול התראה אמיתית (שער P-2), ולכן הבלוק מסומן beta ואומר זאת.
- **השרת מוזג ל-main (2026-11-28, `3422fda`), באישור הבעלים:** בלי אף קובץ תחת `site/`, ו-`captureUrl` נשאר ריק, כך שבאתר החי לא השתנה דבר. `package.json` מבקש Node 20.10 ומעלה (`engines`). אף שירות עדיין לא מריץ את השרת: ניסיון להקים את השירות השני דרך Chrome נכשל כי לוח הבקרה של Railway לא נטען, ולכן הבעלים קיבל הוראות לעשות זאת בעצמו (Empty Service `pinecheck-capture`, שלושה משתנים, start command, healthcheck `/healthz`, watch paths `/server/**`, volume ב-`/data`, ואז Connect Repo על `main` ו-Generate Domain). בדיקה חיה מוכנה: תיבה זמנית אחת, שני משלוחים, קריאה ומחיקה (18 בדיקות; עברה מול עותק מקומי). **אחרי הדחיפה:** האתר נצפה 5 דקות (28 בדיקות כל 10 שניות). בדיקה אחת, כ-40 שניות אחרי הדחיפה, קיבלה 502 גם על `/` וגם על `/sw.js`; כל השאר תקינות, וכל הכתובות עונות כמו קודם (`/server/server.mjs` עונה 404, כלומר קוד השרת לא מוגש). כנראה זה רגע ההחלפה: לשירות האתר אין Healthcheck Path, ו-`npx --yes serve` מוריד את `serve` בזמן ההפעלה, אז Railway מעבירה תנועה לפני שהשרת החדש מקשיב. לא ידוע אם זה קורה בכל דחיפה (בצפיות הקודמות התחלתי לדגום רק אחרי ההחלפה). תיקון מוצע: Healthcheck Path `/` בהגדרות שירות האתר (§11k: מירוץ ההורדה תוקן בקוד; ההגדרה עצמה ממתינה לבעלים).
- **שירות הלכידה רץ (2026-11-28, P-1 נסגר):** הניסיון של הבעלים להקים את השירות מהטלפון נגמר ב-"deploy failed", ואחריו לא היה שירות בשם `pinecheck-capture` באף פרויקט בחשבון (רק `preflight-pine`, ועוד פרויקט ישן ולא קשור, `triumphant-rejoicing`). למה, לא ידוע. לכן הוקם מחדש דרך Railway CLI (5.77.0, הותקן ב-`npm i -g @railway/cli`; ההתחברות נעשתה על ידי הבעלים בקוד חד-פעמי מהטלפון). בפרויקט `PineScript V6 PRO`, סביבת `production`: שירות `pinecheck-capture` (`76cdd29a-4e8a-494b-9cc8-700c9ef0b0f5`), volume `pinecheck-capture-volume` ב-`/data` (us-west2, כמו האתר), המשתנים `CAPTURE_DIR=/data`, `SITE_ORIGINS=https://preflight-pine-production.up.railway.app`, `TRUST_PROXY=1`, start command `node server/server.mjs`, healthcheck `/healthz`, watch paths `/server/**`, מקור `origlisko-dot/preflight-pine` ענף `main`. הכתובת: **https://pinecheck-capture-production.up.railway.app** (פורט 8080). הפריסה הראשונה (`3422fda`) עברה build, healthcheck ו-SUCCESS תוך כ-70 שניות, והיומן אומר `listening on port 8080, storage on, inboxes 0 of 300, site origins 1, client address from the X-Real-IP header`. **בדיקה חיה: 18 מתוך 18** (תיבה זמנית, שני משלוחים, קריאה, CORS, הסרת סוד, מחיקה). **בדיקת התמדה:** התראה נשמרה, השירות נפרס מחדש, ההתראה עדיין שם, ויומן ההפעלה אמר `inboxes 1 of 300` (התיבה נקראה מהדיסק); התיבה נמחקה. בזמן ההחלפה הכתובת לא ענתה כ-6 שניות, והשרת לא רשם outage (הסף הוא 20 שניות), כלומר התראה שנשלחת בדיוק אז הולכת לאיבוד בלי הערה (טופל ב-§11k: הסף הורד ל-5 שניות). פריסה מחדש קורית רק בדחיפה שנוגעת ב-`/server/**`. באותו שלב האתר לא השתנה: `captureUrl` נשאר ריק, ואף דף לא פנה לשרת (הודלק למחרת ב-`464329c`). **לפעם הבאה:** ה-CLI לא נמצא ב-PATH של ה-shell (`%APPDATA%\npm\node_modules\@railway\cli\bin\railway.exe`), התיקייה מקושרת לפרויקט (נשמר ב-`~/.railway`, לא בריפו), ו-Git Bash הופך `/data` לנתיב Windows, אז כל פקודה עם נתיב רצה עם `MSYS_NO_PATHCONV=1`. `railway volume add --service ...` קורס (panic) בלי מזהים מפורשים; עם `--project`, `--environment` ו-`--service` כמזהים הוא עובד.
- **מהמחקר של סשן העיצוב (לפני שמדליקים את הלכידה):** ב-TradingView לכל התראה יש כתובת webhook אחת, כך שמי שכבר שולח התראות לגשר (TradersPost, PineConnector) לא יכול לשלוח גם אלינו. העברה הלאה מהשרת שלנו אפשרית, אבל TradingView מבטלת webhook שלא נענה תוך 3 שניות. לפי התיעוד שלהן, לא נבדק. החלטה של הבעלים.
- **P-3 נסגר והלקוח מוזג ל-`main` (2026-11-29, `464329c` מעל `b0d8ef4`):** הבעלים אישר את ניסוחי הפרטיות ("Approved"), אחרי שמספר ימי היומן של Railway מולא: 7 ימים, כי ה-workspace בתוכנית Hobby (`workspace.plan` דרך ה-CLI, ועמוד ה-logs של Railway). `b0d8ef4` בענף הלקוח ממלא `captureUrl: 'https://pinecheck-capture-production.up.railway.app'` ב-`site/config.js` ומחיל את כל הניסוחים: המשפט "Live capture is optional..." בחמישה דפים, השורות שצומצמו למה שנשאר נכון, ושני קטעים חדשים ב-docs (`#live-capture` בתוך Reality, `#privacy-capture` בפרטיות). שני מבחנים חדשים ב-`tests/capture.test.mjs` בונים כל מספר בטקסט (90 יום, 5,000, 3 MB, 64 KB, 60 בדקה, 30, 120, 20 שניות, 100 פעמים) מ-`server/config.mjs`. הבדיקה הישנה ב-[11] ששורת מגבלות היומן ב-docs נבנית מהקבועים עוקבת עכשיו אחרי המשפט החדש ("In an exported Alerts log only..."). `tests/browser/capture-check.mjs` מחליף עכשיו כל ערך של `captureUrl` בעותק בשרת המקומי ונעצר אם לא הצליח, כדי שלעולם לא יפנה לשרת האמיתי. **החלטות שלי:** תיאור ה-meta של login ("checks, backtesting and pattern analysis, all in your browser") נשאר, כי הוא עדיין נכון; ב-README כתוב `../server/` ולא `server/`, כי ה-README יושב ב-`site/`; בתשובות הצ'אט של home גם `he` קיבל את המשפט האנגלי, כמו הכלל של `data-en`. **בדיקות:** regression PASS (167), יחידה 222/222, דפדפן app 31/31 ו-capture 41/41; בדפדפן מקומי כפתור Live capture (beta) מופיע, השורה החדשה מתחת לפאנל Reality, ו-0 בקשות לשרת הלכידה לפני שפותחים את הבלוק. **מיזוג ופריסה (`464329c`):** ענף הלקוח מוזג ל-`main` והדליק את הלכידה החיה באתר (`captureUrl` פעיל ב-`site/config.js`). המיזוג לא נגע באף קובץ תחת `server/`, כך ששירות הלכידה לא נפרס מחדש.
- **ממתין לבעלים:** שער P-2 (בדיקת webhook חיה מול התראה אמיתית ב-TradingView, ואחריה מוסרת שורת ה-Beta מ-docs).

## 11j. סבב 2026-12-13 — קוד פתוח (PR #1, `58f2f8e`)

PR #1 מענף `open-source-license` (`9d059e8`, מוזג ל-`main` ב-`58f2f8e`):
- **`LICENSE`:** רישיון MIT לקוד של PineCheck (`Copyright (c) 2026 Ori Glisko`), עם הערה מפורשת שהספרייה המוטמעת `site/vendor/lightweight-charts-5.2.0.js` (TradingView Lightweight Charts™ v5.2.0) נשארת תחת Apache License 2.0.
- **`README.md` (בשורש המאגר):** תיאור המוצר והכתובת החיה, פירוט היכולות (Reality Gap עם CSV או שרת הלכידה האופציונלי, 45 כללים, Strategy Tester מקורב, Performance, Labs), הוראות הרצה ובדיקה מקומית (`npm start`, `npm test`, Node 20.10+), מבנה המאגר, מגבלות, הנחיית תרומה ורישיון. *(הערה: ה-README מציין גם ממשק עברית/RTL אף שהמוצר נעול על אנגלית בלבד — ראה §1, §11.)*
- **`.gitignore`:** נוסף `.impeccable/` והוסר ממעקב git הקובץ `.impeccable/hook.cache.json` (מטמון עורך מקומי עם נתיב מכונה).

## 11k. סבב 2026-12-31 — זמינות בפריסות: 502 באתר + חלון ה-6s בשרת הלכידה

יישום צעד 2 מביקורת המוצר ("זמינות ותקינות שירות"): שני תיקוני קוד, וצעד אחד נותר לבעלים בלוח הבקרה של Railway.

- **502 בזמן deploy של שירות האתר — תוקן בקוד; נותר צעד בעלים:** `serve` הוצמד (`"serve": "14.2.8"` ב-`dependencies`, `package-lock.json` חדש), ופקודת ההפעלה שונתה מ-`npx --yes serve site -l $PORT` ל-`serve site -l $PORT`. Railpack מתקין תלויות ב-build (`npm ci` מול ה-lockfile), ולכן ההפעלה כבר לא מורידה את `serve` — השרת מאזין מיד במקום אחרי הורדה של עד כדקה. `.gitignore` קיבל `node_modules/`, וה-README פותח ב-`npm install`. עוגן רגרסיה חדש נועל: גרסה מדויקת של `serve` ב-`dependencies` ופקודת start בלי `npx`. העוגן "לשרת הלכידה אין תלויות" עודכן: `serve` היא תלות של האתר בלבד, ו-`server/` ממשיך לייבא רק מובנים של Node. **נותר לבעלים:** בהגדרות שירות האתר ב-Railway (בלוח הבקרה, לא בקובץ — Config as Code כבר לא נקרא, §7) להגדיר Healthcheck Path `/`, כדי ש-Railway לא תנתב תנועה לפני שהשרת עונה 200. מהסביבה שבה בוצע השינוי אין גישת CLI ל-Railway, ולכן הצעד מתועד ולא בוצע.
- **חלון ה-~6s של אובדן התראות שקט — הומתן:** `outageMs` הורד מ-`20_000` ל-`5_000` (`server/config.mjs`). עצירה ארוכה מ-5 שניות — כולל חלון ההחלפה של ~6 שניות שנצפה ב-2026-11-28 — נרשמת כעת כ-outage, מופיעה בדוח, והאיתותים שנופלים בה יוצאים מההשוואה עם הערה במקום להיספר בשקט כ-"never fired". האובדן עצמו לא ניתן לתיקון בקוד (TradingView שולחת שוב רק אחרי 5xx, לא אחרי שהכתובת לא ענתה), אבל הוא כבר לא שקט. בדיקת B5 נכתבה מחדש: עצירה קצרה מהסף אינה נרשמת, עצירה באורך redeploy (הסף + שנייה) נרשמת, וכל הזמנים נגזרים מ-`CONFIG.outageMs`.
- **תיעוד retry guidance:** ב-`#live-capture` ב-docs נוסף: המשלוח נשלח שוב רק כשהשרת עונה בשגיאה, לא כשהכתובת אינה עונה (כמה שניות בעת עדכון השרת — אירוע נדיר: רק שינוי בקוד השרת פורס מחדש); העצירה נרשמת והאיתותים שבה יוצאים מהספירה; ועמודת Webhook status ביומן ההתראות של TradingView מראה את המשלוח שאבד. בפסקת `#privacy-capture` עודכן "a stop longer than 20 seconds" ל-"5 seconds" (המבחן שבונה את המספר מ-`server/config.mjs` תופס את השינוי).
- **בדיקות הדפדפן:** `tests/browser/app-check.mjs` ו-`capture-check.mjs` מעדיפות את `node_modules/serve` המוצמד על פני מטמון ה-npx (אותו `serve` שהאתר מריץ, עליה מיידית). ב-`app-check.mjs` תוקנה גם עצירת השרת מחוץ ל-Windows (הייתה Windows-בלבד: `taskkill`; כעת SIGTERM לקבוצת התהליך, כמו ב-`capture-check.mjs`) — בלי התיקון הבדיקה לא יכלה לרוץ ב-Linux/macOS.
- **בדיקות:** `npm test` 231/231; דפדפן app 31/31 ו-capture 46/46 (Chrome מקומי מול `node_modules/serve`).

## 12. הצעדים הבאים האפשריים

- **Railway, T0 של שלב 8 — נעשה ב-2026-11-26 (`ad8fe6e`):** Railway מפסיקה לקרוא `railway.json` ב-2026-12-01 ("hard cutoff"). בלוח הבקרה לא היה נתיב קובץ מוגדר (הקובץ שבשורש נקרא אוטומטית), ושלושת השדות (builder, פקודת הפעלה, מדיניות restart) היו נעולים כל עוד הקובץ קיים, אז הצעד היחיד היה להסיר את `railway.json` ואת `site/railway.json` ולדחוף. הפריסה שאחרי עלתה תוך כשלוש דקות והאתר נבדק מול נקודת השוואה שנרשמה לפני: `/` ו-`/docs` 200, `/docs.html` 301 ל-`/docs`, `/gap/ui.js` ו-`/config.js` 200 כ-JavaScript, ו-`/railway.json` עונה עכשיו 404. פקודת ההפעלה מגיעה מ-`scripts.start` ב-`package.json`. **אומת ב-2026-11-28 (דרך ה-CLI):** ה-builder של שירות האתר הוא `RAILPACK`. בעמוד הפריסות הופיע `node@26.13.1`. הפריסה של מיזוג השרת (`3422fda`, 2026-11-27 23:52 UTC) הסתיימה ב-SUCCESS, כך ששדה `engines` ב-`package.json` לא שבר את בניית האתר.
- **שלב 8, המשך — אבני הדרך הפתוחות הבאות:** חלק A (`97cbafb`) וחלק B במלואו — השרת (`3422fda`, P-1 נסגר) והלקוח עם `captureUrl` פעיל ב-`site/config.js` וניסוחי הפרטיות המאושרים (`464329c`, P-3 נסגר) — מוזגו ל-`main` ופעילים (וכך גם PR #1 / `58f2f8e` לקוד פתוח). אבני הדרך הפתוחות הבאות הן:
  1. **שער P-2:** בדיקת webhook חיה מול התראה אמיתית ב-TradingView (ולאחריה הסרת סימון ה-Beta ב-docs).
  2. **שלב 8, חלק C (בקטסט מתוך Pine):** כרגע רק מתווה, וממתין להשלמת P-2.
- **בעלים:** Healthcheck Path `/` לשירות האתר בהגדרות Railway (§11k); O-2 (זוג ייצוא אמיתי מ-TradingView: פותח את RG-6, עסקה פתוחה, ניסוח R7 ושניות ב-List of trades); O-3 (ספי הפסק 10/95%/80%); ההחלטה על "$12/mo" בדפי השיווק.
- **ניקוי (באישור):** ענפים ממוזגים `feature/stage5-app-ux`, `feature/stage6-reality-next`, `docs/stage6-reality`, `origin/open-source-license`, וה-worktree של `claude/design-site-upgrade-b759e5`.
- **רעיונות הבאים** (`docs/superpowers/specs/2026-11-19-feature-ideas.md`, "(2) Later"): מיקוד Pro סביב Reality עם רשימת המתנה מתויגת מקור, Trace mode (קודם לתקן את A1 על `{{`), השוואת השפעה בין גרסאות בספרייה, R2/A2 לפי מיקום הקריאה, היסטוריה מקומית; R10–R11.
- **שלב 3 (שרת):** חשבונות ותשלומים — אחרי ראיה לביקוש ברשימת ההמתנה. הקלטת ההתראות הוקדמה לשלב 8 חלק B בהחלטת הבעלים (P-0, 2026-11-26).
