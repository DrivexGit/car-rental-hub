// Language and emergency detection for the WhatsApp assistant (api/_wa-agent.ts). Pure functions, no I/O: the server decides these,
// never the model. Tested in e2e/api-whatsapp-hardening.mjs.

export type Script = "persian" | "arabic" | "urdu" | "cyrillic" | "latin";

// Letters only Persian has (پ چ ژ گ, Persian kaf U+06A9, Persian yeh U+06CC) and only Urdu has (ٹ ڈ ڑ ں ے ہ).
const PERSIAN_LETTER = /[پچژگکی]/;
const URDU_LETTER = /[ٹڈڑںےہ]/;
const ARABIC_LETTER = /[كيىة]/; // ك ي ى ة (Persian typed on an Arabic keyboard uses them too, so words are checked first)
const AR_BLOCK = /[؀-ۿ]/;
// Words that need no special letter. Greetings and "yes" are the common ones («سلام», «بله»).
const edge = (words: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${words})(?![\\p{L}\\p{M}])`, "u");
const PERSIAN_WORD = edge("سلام|بله|ممنون|مرسی|ببخشید|لطفا|لطفاً|آره|باشه|اوکی|خیلی|کمک|ماشین|ماشینم|خودرو|کردم|کردیم|کنید|کنین|هستم|هستیم|است|را|برای|این|که|چند|فردا|امروز|دارم|ندارم|میخوام|میخواهم|چقدر|قیمت|رزرو|اجاره|تصادف|خراب|شد|شده|نه|ولی");
const ARABIC_WORD = edge("عليكم|وعليكم|يا هلا|حياك|مرحبا|مرحباً|اهلا|أهلا|هلا|شكرا|شكراً|نعم|ايوه|أيوه|عندي|أبغى|ابغى|أبي|ابي|وين|كم|السلام|مساعدة|سيارة|حادث|لو سمحت|ممكن|اريد|أريد|شلون|ايش|وش");

const stripNoise = (t: string) => t.replace(/\[[a-z_]+\]/gi, " ").replace(/https?:\/\/\S+/g, " ").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ").replace(/[\d٠-٩۰-۹]+/g, (m) => (/[۰-۹]/.test(m) ? m : " "));

// Latin words that do not make a message "English": short answers, units, and car names (a Persian or Arabic customer types «ok», «3 days», «Toyota Fortuner»).
const LATIN_NOISE = new Set(("hi hello hey thanks thank thx you please pls plz ok okay yes yeah yep yup sure no nope confirm confirmed book booking it day days week weeks month months am pm aed dhs bye " +
  "toyota nissan mercedes benz bmw audi lexus kia hyundai honda ford chevrolet mitsubishi suzuki mazda porsche range rover land bentley ferrari lamborghini rolls royce tesla gmc jeep dodge cadillac infiniti " +
  "volkswagen vw peugeot renault mg maserati mini volvo fortuner prado camry corolla yaris hilux innova rav kicks patrol sunny altima pathfinder maxima sentra trail xtrail sportage seltos sorento tucson santa fe " +
  "sonata elantra accent creta civic accord cr pilot mustang explorer expedition escape tahoe suburban yukon camaro challenger charger wrangler cherokee pajero outlander asx swift dzire ertiga vitara jimny cx rx nx " +
  "gx lx cla gla glc gle gls amg class series macan cayenne urus huracan aventador ghost cullinan wraith bentayga defender evoque velar discovery cruiser x m c e s g a b gt").split(" "));

/** True when the text is real English: at least two words that are not short answers, units or car names ("Toyota Fortuner", "ok", "3 days" are not). */
function isEnglishText(t: string): boolean {
  const tokens = t.match(/[A-Za-z]+/g) ?? [];
  if (tokens.length <= 4 && tokens.every((w) => /^[A-Z]/.test(w))) return false; // "Land Cruiser Prado": a name, not a sentence
  return tokens.filter((w) => !LATIN_NOISE.has(w.toLowerCase())).length >= 2;
}

/** The script of one message, or null when it has no clue (a photo, a button, "ok", "3 days", a car name, a link, only digits, «تمام»). */
function decide(raw: string): Script | null {
  const t = stripNoise(fixMixed(clip(String(raw ?? "")))); // cut to 1000 characters first (the e-mail pattern is quadratic); Cyrillic look-alikes inside a Latin word read as Latin
  if (/[Ѐ-ӿ]/.test(t)) return "cyrillic";
  if (!AR_BLOCK.test(t)) return isEnglishText(t) ? "latin" : null;
  if (URDU_LETTER.test(t)) return "urdu";
  if (PERSIAN_LETTER.test(t)) return "persian";
  const norm = t.replace(/ك/g, "ک").replace(/[يى]/g, "ی"); // a Persian writer on an Arabic keyboard
  if (PERSIAN_WORD.test(norm) && !ARABIC_WORD.test(t)) return "persian";
  if (ARABIC_WORD.test(t) || ARABIC_LETTER.test(t)) return "arabic";
  if (/[۰-۹]/.test(t)) return "persian";
  return null;
}

// First names that are Persian rather than Arabic (they have no letter only Persian has): a lead's name is a clue when the messages have none («سارا»).
const PERSIAN_NAME = edge("سارا|مریم|زهرا|نرگس|نسرین|الهام|مینا|مهسا|ندا|نگار|پریسا|شیما|سمیرا|سحر|لیلا|ستاره|آرزو|نازنین|یاسمن|ساناز|مهناز|شیرین|فرشته|بهار|سپیده|رضا|حسین|حسن|امیر|مهدی|کامران|کیان|آرش|بهرام|پیمان|داریوش|فرهاد|سعید|مجید|حمید|کامیار|بابک|پوریا|سینا|نیما|مهرداد|فرزاد|رامین|آرمان|بهزاد|شهرام|کاوه|ارشیا|علیرضا|محمدرضا|امیرحسین|غلامرضا");
const nameScript = (name: string): Script | null => { const own = decide(name); if (own) return own; const n = clip(name).replace(/ك/g, "ک").replace(/[يى]/g, "ی"); return AR_BLOCK.test(n) && PERSIAN_NAME.test(n) && !ARABIC_WORD.test(name) ? "persian" : null; };

/** Script of the customer's latest message. With no clue in it, the language of the earlier messages (newest first), then of the lead's name. */
export function scriptOf(text: string, prior: string[] = [], leadName: string | null = null): Script {
  const own = decide(text);
  if (own) return own;
  for (const p of prior) { const s = decide(p); if (s) return s; }
  return (leadName && nameScript(leadName)) || (AR_BLOCK.test(String(text ?? "")) ? "arabic" : "latin");
}

export const LANG_NAME: Record<Script, string> = { persian: "Persian (Farsi)", arabic: "Arabic", urdu: "Urdu", cyrillic: "Russian", latin: "the language of the customer's message (English unless they write another language)" };
export const LANG_CODE: Partial<Record<Script, string>> = { persian: "fa", arabic: "ar", latin: "en" };

// Fixed safety steps for an emergency, sent by the server so they never depend on the model. No promise of a time: "as soon as possible".
export const SAFETY: Record<string, string> = {
  persian: "اگر کسی آسیب دیده یا در خطر است، فوراً با ۹۹۹ (پلیس و آمبولانس) تماس بگیرید. اگر ممکن است در جای امنی بایستید، چراغ‌های هشدار را روشن کنید و از صحنه و خودروها عکس بگیرید. تیم ما در جریان قرار گرفت و در اسرع وقت با شما تماس می‌گیرد. لطفاً لوکیشن خود را همین‌جا بفرستید.",
  arabic: "إذا كان هناك مصاب أو خطر، اتصل فوراً بالرقم 999 (الشرطة والإسعاف). إن أمكن، توقف في مكان آمن، شغّل إشارات التحذير، والتقط صوراً للمكان والسيارات. تم إبلاغ فريقنا وسيتواصل معك في أقرب وقت ممكن. يرجى إرسال موقعك هنا.",
  cyrillic: "Если кто-то ранен или в опасности, немедленно звоните 999 (полиция и скорая). По возможности остановитесь в безопасном месте, включите аварийку и сфотографируйте место и машины. Наша команда уведомлена и свяжется с вами как можно скорее. Пришлите, пожалуйста, вашу геолокацию.",
  urdu: "اگر کوئی زخمی یا خطرے میں ہے تو فوراً 999 (پولیس اور ایمبولینس) پر کال کریں۔ اگر ممکن ہو تو محفوظ جگہ پر رک جائیں، ہیزرڈ لائٹس آن کریں اور جگہ اور گاڑیوں کی تصاویر لیں۔ ہماری ٹیم کو اطلاع دے دی گئی ہے اور وہ جلد از جلد آپ سے رابطہ کرے گی۔ براہ کرم اپنی لوکیشن یہاں بھیجیں۔",
  latin: "If anyone is hurt or in danger, call 999 (police and ambulance) right away. If you can, move to a safe place, turn on the hazard lights and take photos of the scene and the cars. Our team has been told and will contact you as soon as possible. Please send your location here.",
};
export const safetyFor = (s: Script) => SAFETY[s] ?? SAFETY.latin;
// The short text for a voice note we cannot listen to while an emergency is open.
export const SAFETY_SHORT: Record<string, string> = {
  persian: "اگر کسی آسیب دیده یا در خطر است، فوراً با ۹۹۹ تماس بگیرید. تیم ما در جریان است و در اسرع وقت با شما تماس می‌گیرد. لطفاً پیام را بنویسید یا لوکیشن بفرستید.",
  arabic: "إذا كان هناك مصاب أو خطر، اتصل فوراً بالرقم 999. تم إبلاغ فريقنا وسيتواصل معك في أقرب وقت ممكن. يرجى الكتابة أو إرسال موقعك.",
  cyrillic: "Если кто-то ранен или в опасности, сразу звоните 999. Наша команда уведомлена и свяжется с вами как можно скорее. Напишите сообщение или пришлите геолокацию.",
  urdu: "اگر کوئی زخمی یا خطرے میں ہے تو فوراً 999 پر کال کریں۔ ہماری ٹیم کو اطلاع ہے اور وہ جلد از جلد رابطہ کرے گی۔ براہ کرم لکھ کر بتائیں یا لوکیشن بھیجیں۔",
  latin: "If anyone is hurt or in danger, call 999 right away. Our team has been told and will contact you as soon as possible. Please type your message or send your location.",
};
// The text for a breakdown or a customer stuck on the road (no danger to life said): the team is told, as soon as possible, no promise of a time, no 999.
export const ASSIST_TEXT: Record<string, string> = {
  persian: "متأسفیم. تیم ما در جریان قرار گرفت و در اسرع وقت با شما تماس می‌گیرد. اگر در جاده هستید، در جای امنی بایستید و چراغ‌های هشدار را روشن کنید. لطفاً لوکیشن خود را همین‌جا بفرستید.",
  arabic: "نعتذر عن ذلك. تم إبلاغ فريقنا وسيتواصل معك في أقرب وقت ممكن. إذا كنت على الطريق، توقف في مكان آمن وشغّل إشارات التحذير. يرجى إرسال موقعك هنا.",
  cyrillic: "Сожалеем об этом. Наша команда уведомлена и свяжется с вами как можно скорее. Если вы на дороге, остановитесь в безопасном месте и включите аварийку. Пришлите, пожалуйста, вашу геолокацию.",
  urdu: "ہمیں افسوس ہے۔ ہماری ٹیم کو اطلاع دے دی گئی ہے اور وہ جلد از جلد آپ سے رابطہ کرے گی۔ اگر آپ سڑک پر ہیں تو محفوظ جگہ پر رک جائیں اور ہیزرڈ لائٹس آن کریں۔ براہ کرم اپنی لوکیشن یہاں بھیجیں۔",
  latin: "Sorry to hear that. Our team has been told and will contact you as soon as possible. If you are on the road, move to a safe place and turn on the hazard lights. Please send your location here.",
};
export const assistFor = (s: Script) => ASSIST_TEXT[s] ?? ASSIST_TEXT.latin;
export const safetyShortFor = (s: Script) => SAFETY_SHORT[s] ?? SAFETY_SHORT.latin;

// ---- emergency detection (independent of the model; the server decides, never the model) ----
// The text is normalised first (NFKC, no invisible or format characters, no tatweel or vowel marks, one kaf/yeh, one space) and then read in windows of 1000 characters (at most 8,
// so up to about 7,200 characters; WhatsApp texts are at most 4096), so a message cannot hide a word with invisible letters or Arabic-keyboard spellings or in the middle of a long text; Cyrillic look-alike letters are read as Latin for the English words. Patterns are written once and
// passed through `canon` so they match that form. Four levels:
//   hard   accident, hit by another car, theft, fire or smoke, injury, ambulance, brakes failed: staff alerted, bot paused, safety text with 999.
//   assist breakdown, flat tyre, dead battery, out of fuel, locked keys, stranded, tow: staff alerted, bot paused, short text "our team will contact you as soon as possible" (no 999).
//   soft   police, or a hard/assist word that may be old news: staff alerted, bot not paused, no text.
//   null   no emergency (a question about a car's history, a policy question, "accident free", "fire red", "crash course").
const canon = (s: string) => s.replace(/ك/g, "ک").replace(/[يى]/g, "ی");
// clip is for the language check only (the e-mail pattern in stripNoise is quadratic); the emergency check reads the whole text in windows (see emergencyLevel)
export const clip = (t: string, n = 1000) => (t.length <= n ? t : `${t.slice(0, n / 2)} ${t.slice(-n / 2)}`);
// every format character (Unicode class Cf: zero-width, direction marks and isolates, soft hyphen, BOM, Arabic letter mark, tag characters U+E0000-E007F) plus the blank fillers that are letters or marks
const INVISIBLE = /[\p{Cf}\u{E0000}-\u{E007F}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0]/gu;
const MAX_TEXT = 20000; // a hard ceiling on the work for one text (a WhatsApp text is at most 4096)
export const normalize = (raw: unknown): string =>
  canon(String(raw ?? "").slice(0, 4 * MAX_TEXT).normalize("NFKC").replace(INVISIBLE, "").slice(0, MAX_TEXT).replace(/[’‘`´]/g, "'").replace(/ـ/g, "").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase());

// Cyrillic letters that look like Latin ones ("ассіdent"). Used on words that already mix both alphabets, and on a second Latin copy of the text for the English words only.
const LOOK: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", х: "x", у: "y", і: "i", ј: "j", ѕ: "s", һ: "h", ԁ: "d", к: "k", т: "t", м: "m" };
export const toLatin = (w: string) => w.replace(/[а-яёіјѕһԁ]/gi, (ch) => LOOK[ch.toLowerCase()] ?? ch);
export const fixMixed = (t: string) => t.replace(/[\p{L}\p{M}]+/gu, (w) => (/[a-z]/i.test(w) && /[Ѐ-ӿ]/.test(w) ? toLatin(w) : w));

const L = (s: string) => `(?<![\\p{L}\\p{M}])(?:${s})(?![\\p{L}\\p{M}])`; // whole word
const P = (s: string) => `(?<![\\p{L}\\p{M}])(?:${s})`; // word start (Persian, Russian)
const AR = (s: string) => P(`(?:ال|وال|بال|لل|ب|و|ل)?(?:${s})`); // Arabic: optional prefix
type Kind = { en: RegExp; x: RegExp };
const mk = (en: string, fa: string, ar: string, ru: string, ur: string): Kind => ({
  en: new RegExp(canon(L(en)), "giu"),
  x: new RegExp(canon([P(fa), AR(ar), P(ru), L(ur)].join("|")), "giu"),
});
const NOT_BOOKING = "(?! (?:the |my |a |an |our )?(?:booking|app|process|rental|order|reservation|chat|payment|application|form|conversation|journey|trip))";
// HARD: a real emergency.
const HARD = mk(
  "accidents?|crash(?:ed|es|ing)?(?! (?:course|test|tests|testing|rating|ratings|report|pad|landing|diet|safety|cushion))|collisions?|collided|" +
  "(?:got |was |been |is |am |were )?(?:hit|rammed|bumped|struck|rear[- ]?ended|sideswiped|clipped) (?:by|from behind|from the (?:back|side))|" +
  "(?:someone|somebody|another car|a car|a truck|a bus|a van|an suv|a vehicle|a driver|he|she|they|some guy|a guy) (?:\\w+ ){0,2}(?:hit|rammed|bumped|struck|scraped|scratched|dented|damaged|backed into|crashed into|ran into|rear[- ]?ended|sideswiped) (?:my|the|our|this) (?:car|vehicle|suv|rental|bumper|door)|" +
  "(?:hit|rammed|rear[- ]?ended|sideswiped|bumped) (?:my|the|our) (?:car|vehicle|rental|suv)|i (?:just |accidentally |slightly )?(?:hit|rammed|bumped|struck|scraped|backed into|rear[- ]?ended|sideswiped|side-?swiped|clipped) (?:a|an|the|another|someone|something|somebody)|(?:someone|somebody|they|people|a man|two men|some guys) (?:is |are |was |were )?(?:breaking|broke) into (?:my|the|our) (?:car|vehicle|suv|rental)|" +
  "(?:hit|hits) (?:a|an|another|the) (?:wall|pole|post|lamp ?post|car|vehicle|tree|fence|barrier|curb|kerb|guard ?rail|pillar|column|truck|bus|van|taxi|bike|motorcycle|sign|gate|building|divider|median|rock|camel|animal|dog|cat|person|pedestrian|man|woman|child|kid)(?! (?:dealership|show|wash|rental|rent|park|seat|key|keys|model|brand|company|agency|insurance|loan|price|hire|garage|shop|lot))|hit[- ]and[- ]run|crashed into|ran into|run into|brakes? (?:are |is |were |have |has |had )?(?:failed|fail|stopped working|not working|gone|are gone|went out|don'?t work|doesn'?t work|isn'?t working|aren'?t working)|no brakes|lost (?:the |my )?brakes|lost control|" +
  "carjack\\w*|" +
  // round 6: being hit as the object ("someone hit me", "a truck rammed me", "the other driver hit us"), "my car got hit", fender bender, bumping into things
  "(?:hit|hits|rammed|struck|rear[- ]?ended|sideswiped|clipped|t[- ]?boned|knocked)(?: \\w+){0,2}? (?:me|us)(?! up\\b)(?![\\p{L}])|(?:bumped|crashed|smashed|slammed|plowed|ploughed|ran|run|backed|drove|skidded|collided|rammed)(?: \\w+)? (?:in)?to (?:me|us)(?![\\p{L}])|" +
  "(?:i|we) (?:just )?(?:got|was|were) (?:hit|rammed|struck|rear[- ]?ended|sideswiped|clipped|t[- ]?boned|smashed)|(?:my|our|the|this) (?:\\w+ )?(?:car|vehicle|suv|rental|bumper|door) (?:\\w+ )?(?:got|was|has been|just got|just was|been) (?:hit|rammed|struck|smashed|rear[- ]?ended|sideswiped|clipped|t[- ]?boned)|" +
  "(?:i|we) (?:just |accidentally |slightly )?(?:hit|rammed|bumped|struck|backed into|rear[- ]?ended|sideswiped|clipped) (?:it|them|him|her|that|this|mine)(?![\\p{L}])|(?:hit|rammed|struck|rear[- ]?ended|sideswiped|clipped|smashed into|crashed into|ran into) mine(?![\\p{L}])|fire (?:in|under|inside) (?:the |my |our )?(?:engine|hood|bonnet|car|vehicle|suv|rental|bus|van|truck)|"+
  "fender[- ]?bender|(?:bumped|crashed|smashed|slammed|plowed|ploughed|ran|backed|drove|scraped|skidded) (?:in)?to (?:a|an|the|another) (?:wall|pole|post|lamp ?post|tree|fence|barrier|curb|kerb|guard ?rail|pillar|column|truck|bus|van|taxi|bike|motorcycle|sign|gate|building|divider|median|car|vehicle)|" +
  "(?:car |engine |vehicle |hood |bonnet |bus |van )(?:is |has |just |caught |was )*on fire|caught fire|catching fire|on fire|(?:there'?s|there is|there was) (?:a )?fire|(?:see|saw|smell|smelled) (?:a )?fire|(?:(?<![\\s\\S])|(?<=(?:^| )(?:a|the|my|our|car|engine|is|help|call|there is|small|big) ))fire(?![\\s\\S])|" +
  "smoke (?:is |was )?(?:coming|comes|from|pouring|rising|out)|smoking engine|(?:engine|car|hood|bonnet) (?:is )?(?:smoking|smokes)|(?:i|we) (?:see|smell|saw|smelled) (?:smoke|burning)|burning smell|" +
  "injur(?:y|ies|ed)|(?:i'?m|i am|im|we'?re|we are|he'?s|she'?s|they'?re|he is|she is|they are|someone is|somebody is|people are|my \\w+ (?:is|are)|i got|we got|got|is|are|was|were) (?:badly |seriously |really |very |a bit |a little )?hurt(?! (?:that|by|because|about|when|as|since|my (?:feelings|pride)|the way))|" +
  "(?:someone|somebody|people|passengers?|driver|child|kid) hurt|bleeding(?! edge)|ambulance|paramedics?|unconscious|heart attack|can'?t breathe",
  "تصادف(?!ی)|تصادم|حادث|حوادث|(?:آتش|آتیش) (?:گرفت|گرفته|گرفتم|گرفتیم|گرفتن|گرفتند|میگیره|می گیره|زد|سوزی)|(?:زد|زدن|زدند|کوبید|کوبیدن|خورد|خوردن) (?:به|توی|تو) (?:من|ما|ماشین\\S*|خودرو\\S*)|آتشسوزی|آتش سوزی|در حال سوختن|زخمی|مجروح|اورژانس|آمبولانس|خونریزی|ترمز[^.\\n]{0,10}(?:نمی|بریده|نداره|بریدن)|" +
  "دود (?:می ?آ|می ?ا|می ?ده|میاد|میاره|داره|بلند|کرد|زد|از|خارج|بیرون)|(?:زیر کاپوت|موتور|ماشین)[^.\\n]{0,25}دود|" +
  "(?<!بد |خوب |بی ?ادبانه |محترمانه |مودبانه |زشت |تند |سرد |درست |اشتباه |بدی )برخورد (?:کردم|کردیم)|(?<!غذا |ناهار |شام |صبحانه |قرص |دارو |نان |نون |چای |قهوه |آب |میوه |شیرینی |چیزی )(?:خوردم|خوردیم) (?:به|بهش|بهم)(?! (?:خاطر|همین|دلیل|امید|جای|همراه|علاوه|نظرم|نظر|زودی))|(?:ماشین|خودرو)\\S*(?: \\S+){0,2} برخورد (?:کرد|کردن|شد)|" +
  "به (?:(?!زنگ|پیام|حرف|سر|ایمیل|تماس)\\S+ ){0,2}(?:ماشین|خودرو|پراید|پژو|سمند|دیوار|تیر|ستون|درخت|گارد|نرده|جدول|کامیون|اتوبوس|موتور|پاترول|تاکسی)\\S*(?: (?!زنگ|پیام|حرف)\\S+){0,2} (?:زد|زدم|زدیم|خورد|خوردم|خوردیم|کوبید|کوبیدم|کوبیدیم)|(?:ماشین|خودرو)\\S* (?:رو |را )?(?:زدن|زد|کوبید|کوبیدن)|ضربه (?:زد|خورد|زدن)|(?:بهم|بهمون|بهش|بما) (?:زد|زدن|کوبید)",
  "ضربت (?:ال)?(?:عمود|جدار|حاجز|رصیف|سور|شجر|باب|ستون|سیار)\\S*|حوادث|حرائق|اشتعل\\S*(?: \\S+){0,3} (?:ال)?(?:سیار|مرکب|محرک|عرب)|(?:ال)?نار (?:\\S+ )?(?:ال)?(?:سیار|مرکب|محرک|عرب)|حادث|اصطدا?م|تصادم|صدمت|صدمنی|ضربنی|ضربت (?:ال)?سیار|ضرب(?:وا)? (?:ال)?سیار|ارتطم|دعم(?:نی|ت|وا)|دعس(?:نی|ت|وا)|انقلب|حریق|احترق|تحترق|ولعت|دخان|مصاب(?!یح)|إصابة|اصابة|جریح|نزیف|مجروح|إسعاف|اسعاف|(?:ال)?(?:فرامل|فرملة|مكابح|مکابح) (?:ما |تعطلت|خربت|فشلت)|فقدت (?:ال)?(?:سیطرة|تحکم)",
  "авари(?!йн)|дтп|пожар|загорел(?!\\p{L}* (?:\\p{L}+ )?(?:лампочк|индикатор|значок|check|чек|ошибк|датчик|контрольн))|(?<!лампочка )(?<!индикатор )горит(?! (?:лампочк|индикатор|значок|check|ошибк))|травм|ранен|скорая|скорую|ударил|врезал|въехал|задел|сбил|столкнул|столкновени|отказали тормоза|тормоза отказали|тормоз\\p{L}*(?: \\p{L}+){0,2} (?:не (?:работа\\p{L}*|тормоз\\p{L}*|держ\\p{L}*)|отказ\\p{L}*|пропал\\p{L}*)|нет тормозов|потерял\\p{L}* тормоз|дымит|дымится|дым (?:из|идет|идёт|валит)|(?:идет|идёт|валит|повалил)\\p{L}* дым",
  "جل (?:رہی|رہا|گئی|گیا)|حادثہ|حادثات|ایکسیڈنٹ|ایکسیڈینٹ|ٹکر|ٹکرا|ٹکرائی|آگ|دھواں|دھوئیں|زخمی|ایمبولینس|بریک (?:فیل|کام نہیں)",
);
// ASSIST: the car cannot go on or the customer is stuck; no danger to life is said.
const ASSIST = mk(
  "broke ?down|broken ?down|break ?down|breakdown|(?:car|vehicle|engine|suv) (?:is |has |just |totally )*(?:broken|dead|died|stalled|overheated|overheating)|(?:my |the )?(?:car|engine) (?:stopped|shut off|cut out)|stalled|overheat\\w*|" +
  `(?:won'?t|wouldn'?t|will not|does not|doesn'?t|did not|didn'?t|not) (?:even |want to )?(?:start|turn on|turn over|crank)(?:ing)?${NOT_BOOKING}|` +
  `(?:can'?t|cannot|can not|unable to|couldn'?t) (?:get )?(?:it |the car |my car |the engine |this car )?(?:to )?start(?:ed)?${NOT_BOOKING}|` +
  "battery (?:is |has |went |just )*(?:dead|flat|died|down|drained|low)|(?:dead|flat) battery|flat[ -](?:tyre|tire)s?|(?:tyre|tire)s? (?:is |are |has |just |got |went )*(?:flat|burst|blown|punctured|gone|blew)|punctured?|puncture|blow ?out|" +
  "(?:ran|run|running) out of (?:petrol|gas|gasoline|fuel|diesel)|out of (?:petrol|gas|gasoline|fuel|diesel)|locked (?:myself |ourselves )?(?:out|(?:the |my |our )?keys?)|(?:lost|losing|lose|misplaced) (?:the |my |our )?(?:car )?keys?|keys? (?:are |is )?(?:lost|locked|stuck|inside)|keys? (?:in|inside) the car|" +
  "stranded|(?:stuck|trapped|bogged) (?:in|on) (?:the )?(?:sand|desert|mud|road|highway|dunes|wadi)|(?:need|send|call|get|want|require) (?:a )?(?:tow|towing|recovery|roadside)(?: truck| service| assistance)?|tow truck|towed",
  "خراب (?:شد|شده|کرد)|خاموش (?:شد|شده)|روشن نمی|استارت نمی|پنچر|ترکید|لاستیک[^.\\n]{0,15}(?:ترکید|پنچر|خالی|باد)|باتری[^.\\n]{0,15}(?:تموم|خوابید|خالی|ضعیف|نداره|خوابیده|تمام)|بنزین[^.\\n]{0,8}(?:تموم|تمام|نداره|ندارم|نداریم)|قفل (?:کرد|شد|کردم)|کلید[^.\\n]{0,12}(?:گم|جا|تو ماشین|داخل)|گیر (?:کرد|افتاد|کردم|کردیم|افتادم)|(?:وسط|تو) (?:جاده|بیابان|کویر|شن|راه)|جرثقیل|یدک ?کش|امداد|ماشین (?:ایستاد|وایستاد|نمیره)",
  "تعطلت|عطل(?!ة|ات|تی|ه)|بنشر|(?:ال)?[إا]طار\\S*(?: \\S+){0,2} (?:انفجر|انفجرت|تفجر|فاضی|ثقب|خلص|نزل|فرغ)|انفجر\\S* (?:ال)?(?:[إا]طار|عجل|کفر)|(?:ال)?(?:عجل|کفر)\\S* (?:انفجر|بنشر|فاضی)|خربت|خربان[ةه]?|ما تشتغل|ما تدور|ما تشغل|توقفت|وقفت|طفت|انطفت|انطفأت|بطاری[ةه] (?:خلصت|فاضیة|ماتت|خربت|ضعیفة)|(?:خلص|خلصت|نفد|نفذ) (?:ال)?بنزین|ما عندی بنزین|بنزین (?:خلص|خالص)|محبوس|علقت|عالق|مقفل|ضاعت المفاتیح|ضیعت المفتاح|نسیت المفتاح|المفتاح (?:داخل|جوا|بالسیارة|فی السیارة)|سطحة|ونش|غرزت",
  "сломал|не заводится|не завелс|заглох|заглохл|прокол|спустил|пробило колесо|лопнуло колесо|колесо (?:спустило|пробило|лопнуло)|аккумулятор (?:сел|разряд)|сел аккумулятор|разрядил|закончил\\p{L}* (?:бензин|топливо)|кончил\\p{L}* бензин|нет бензина|бензин закончился|заперл|ключи (?:внутри|остались|в машине)|потерял\\p{L}* ключ|ключ\\p{L}* в машине|эвакуатор|застрял|перегрел|не едет",
  "گاڑی خراب|خراب ہو|پنکچر|پنچر|بند ہو گئی|اسٹارٹ نہیں|سٹارٹ نہیں|بیٹری (?:ختم|ڈیڈ|خراب|ڈاؤن)|پیٹرول (?:ختم|نہیں)|چابی|چابیاں|ٹوئنگ|پھنس|ٹائر (?:پھٹ|فلیٹ)",
);
// SOFT: could be an emergency or not (police). The staff are told, the bot is not paused and no safety text is sent.
const SOFT = mk(
  "(?<!traffic )police (?:stopped|arrested|took|seized|impounded|came|are here|is here|are coming|asked)|(?:need|call|calling|called|get|send) (?:a |the )?police(?! (?:clearance|report|fee|station|certificate))|" +
  "i (?:just |accidentally |slightly |lightly )?(?:scratched|scraped|dented|damaged|scuffed|keyed|chipped) (?:the |my |our |a )?(?:\\w+ ){0,2}(?:bumper|door|mirror|fender|wheel|rim|car|vehicle|side|hood|bonnet|windshield|windscreen|panel|paint|body)|" +
  "(?:car|vehicle|suv|rental)(?: \\w+){0,2} (?:was |got |been |has been |is )?(?:broken into|vandali[sz]ed|keyed|burglari[sz]ed|scratched|dented)|(?:broke|break|broken|breaking) into (?:my |the |our )?(?:car|vehicle)|" +
  "(?:someone|somebody|a person|they|kids|people) (?:\\w+ ){0,2}(?:scratched|keyed|dented|vandali[sz]ed|smashed) (?:my|the|our) (?:\\w+ ){0,2}(?:car|vehicle|window|windshield|mirror|door|bumper)|(?:window|windshield|windscreen|mirror) (?:was |is |got )?(?:smashed|broken|cracked|shattered)",
  "پلیس(?! (?:راهنمایی|راهور|راه))|خط (?:انداخت|افتاد)\\S*|خط و خش|خش (?:انداخت|افتاد|برداشت)|فرو ?رفتگی|شیشه[^.\\n]{0,15}(?:شکست|خرد)",
  "(?:ال)?شرط[ةه]|(?:ال)?بولیس|خدش\\S*|کسر\\S* (?:ال)?(?:زجاج|مرایا|مرای[ةه])|(?:ال)?(?:زجاج|مرایا|مرای[ةه]) (?:انکسر|مکسور|تکسر)|کسروا|تکسیر",
  "поцарапал\\p{L}*|царапин\\p{L}*|вмятин\\p{L}*|помял\\p{L}*|(?:разбил\\p{L}*|разбит\\p{L}*) (?:\\p{L}+ ){0,2}(?:стекл|зеркал|фар|окн)\\p{L}*|вскры\\p{L}* (?:\\p{L}+ )?(?:машин|авто)\\p{L}*|взлом\\p{L}*|взломал\\p{L}*",
  "خراش|ڈینٹ|شیشہ ٹوٹ",
);
// THEFT: only a stolen CAR is an emergency. "My card was stolen, can I pay with another card?" is not (see emergencyLevel).
const THEFT = mk(
  "stolen|stole|steal(?:ing)?|thieves|thief|theft|robbed|robbery|burglar\\w*",
  "سرقت|دزدی|دزدید\\S*|دزدیده|سرق",
  "سرق[ةه]|سرقوا|مسروق\\S*|انسرق\\S*|لصوص",
  "угон\\p{L}*|угна\\p{L}*|украл\\p{L}*|краж\\p{L}*|ограбил\\p{L}*|ограблен\\p{L}*|воров\\p{L}*",
  "چوری",
);
// ---- round 7: clear event reports that the first six lists missed (found by the independent judges), same deny / remark logic as HARD ----
const HARD7 = mk(
  "(?:car|engine|vehicle|suv|rental|hood|bonnet)(?: \\w+){0,2} (?:is |was |just |has |keeps )*(?:burning|burnt|burned|smoking|exploded|exploding)|" +
  "flames?(?: \\w+){0,3} (?:coming|come|comes|out|from|shooting|everywhere)|(?:coming|shooting) (?:out |from )?flames?|" +
  "airbags? (?:\\w+ )?(?:deployed|went off|popped|inflated|exploded)|(?:got|been|was|is|were|just|gets) totall?ed|totall?ed (?:the |my |our )?(?:car|vehicle|suv|rental)|" +
  "(?:car|vehicle|suv|rental)(?: \\w+){0,2} (?:rolled|flipped|overturned|tipped|capsized)|rolled (?:over|the car|my car)|(?:flipped|overturned|rolled) (?:the|my|our) (?:car|vehicle|suv|rental)|(?:we|i) (?:just )?(?:flipped|overturned|rolled)\\b|" +
  "(?:truck|car|bus|van|suv|someone|somebody|vehicle|lorry|taxi) (?:\\w+ )?(?:hit|rammed|struck) the (?:back|rear|front|side) of (?:my|the|our)(?: \\w+)? (?:car|vehicle|suv|rental)|(?:hit|rammed) (?:me |us )?(?:from )?(?:the )?(?:back|behind)|" +
  "(?:i|we) (?:just )?swerved|swerved (?:in)?to|(?:i|we) (?:just )?skidded|nicked (?:my|the|our) (?:rental|car|vehicle|suv)|(?:wheel|tyre|tire)s? (?:\\w+ )?(?:came|fell|flew|coming|come) off|" +
  "banged (?:his|her|my|their|the) head|(?:head|face|arm|leg) (?:is )?bleeding|acident\\w*|accidnt\\w*|accdent\\w*|axident\\w*|acsident\\w*|accidant\\w*|crashd|(?:got|was|were|is|are) (?:knocked out|unconscious|fainted)|passed out|fainted|not breathing",
  "تصادق|تصاتف|تسادف|چپ (?:کرد|شد|کردم|کردیم)|واژگون|وارونه (?:شد|شدیم)|" +
  "(?:ماشین|خودرو|موتور|کاپوت|پراید|سمند)[^.\\n]{0,25}(?:می ?سوز|سوخت(?! ?(?:گیری|گیر|رسان|تموم|تمام|نداره|ندارم|کم|زیاد|مصرف|بنزین|سنج))|شعله|بخار)|(?:می ?سوزه|می ?سوزد|شعله)[^.\\n]{0,10}(?:ماشین|خودرو|موتور)|" +
  "بیهوش|بی ?هوش|از هوش رفت\\S*|غش (?:کرد|کرده|کردن)|نفس نمی ?کش|بوی (?:سوختگی|سوختن|دود|سوخت)|بخار (?:می ?آ|می ?ا|میاد|می ?ده|بلند|از|زد)|" +
  "(?:زد|زدن|زدند|کوبید|کوبیدن) (?:بهم|بهمون|بهش|به من|به ما)|(?:بهم|بهمون) (?:زد|کوبید)(?:ن|ند)?|کوبید (?:بهم|بهمون)|" +
  "(?:زد|زدن|زدند|کوبید|کوبیدن|خورد|خوردن) (?:به|توی|تو) (?:عقب|جلو|پهلو|بغل|پشت|سپر|درب|در)\\S*|فرار کرد|" +
  "(?:رفتم|رفتیم|پیچید\\S*|کشیدم|کشیدیم|زدم|زدیم|خوردم|خوردیم) (?:تو|توی|به|داخل|رو|روی) (?:جدول|دیوار|گارد|نرده|درخت|ستون|تیر|بتن|کانال|جوی|پل)|سپر[^.\\n]{0,10}(?:شکست|خرد|افتاد|ترک)|" +
  "برق ?گرفت\\S*|منفجر|انفجار|ترمز (?:نگرفت|نمی ?گیره|نمی ?گیرد)|کنترل[^.\\n]{0,12}از دست (?:دادم|دادیم|رفت)",
  "ضربت(?:نی|نا)|صدمت(?:نی|نا)|دعست(?:نی|نا)|ضربوا(?:نی|نا)|تحطم\\S*|تهشم\\S*|تدخن|یدخن|یطلع دخان|تطلع دخان|ینزل دخان|یخرج دخان|دخان|" +
  "(?:ال)?سیار\\S*(?: \\S+){0,2} (?:تحترق|تشتعل|انقلبت|احترقت|اشتعلت|تحطمت|تدخن)|مغمی|اغمی\\S*|فقد(?:ت|ان)? (?:ال)?وعی|یختنق|ما یتنفس|(?:ال)?محرک\\S*(?: \\S+){0,2} (?:انفجر|انفجرت)|(?:ال)?(?:سیار|مرکب)\\S* انفجرت|انفجار (?:ال)?(?:محرک|سیار|مرکب)",
  "перевер[нт]\\p{L}*|опрокин\\p{L}*|кувырк\\p{L}*|без сознания|потерял\\p{L}* сознани\\p{L}*|потеряла сознани\\p{L}*|обморок\\p{L}*|потерял\\p{L}* управлени\\p{L}*|потеряли управлени\\p{L}*|занесло|вынесло|" +
  "вылетел\\p{L}* (?:с|в|на)|задымил\\p{L}*|подушк\\p{L}* (?:безопасности )?(?:сработал\\p{L}*|раскрыл\\p{L}*|выстрел\\p{L}*)|врезал\\p{L}*|(?:колесо|колёса) (?:оторвал\\p{L}*|слетел\\p{L}*)|не дышит|взрыв\\p{L}*|взорвал\\p{L}*",
  "الٹ (?:گئی|گیا|گ\\p{L}*)|پلٹ (?:گئی|گیا)|بے ?ہوش|بیہوش|کنٹرول کھو|(?:دیوار|کھمبے|درخت|ستون|ٹرک|گاڑی|بس) (?:میں|سے|پر) (?:مار|ٹھوک|ٹکر)|بریک (?:نہیں (?:لگ|کام)|فیل|خراب)|ایکسیڈنٹ ہو|ٹکر ہو|دھماکہ|گاڑی (?:میں )?آگ",
);
// ---- round 8 (the last): vocabulary and the holes the round 7 judges found. Same rule as before: this is a BACKUP net, the model is the main judge of an emergency (see _wa-second.ts). ----
// The model is asked about every message that has a danger word and stayed "soft"; the lists only have to be wide enough that a real emergency is never "null".
const HARD8 = mk(
  // English: armed threat, chase, medical, death, water / ravine, child locked in a car, gas + dizziness
  "(?:a |the |my )?(?:guns?|knife|knives|pistols?|weapons?|machetes?|firearms?|rifles?|revolvers?)(?: \\w+){0,3} (?:at|to|on|against) (?:me|us|my (?:head|face|neck)|our)|" +
  "(?:pointing|pointed|points|aimed|aiming|waving|flashed|showed|pulled|holding|held|threatened|threatening|threatens)(?: \\w+){0,3} (?:a |the )?(?:guns?|knife|knives|pistols?|weapons?|machetes?|firearms?|rifles?|revolvers?)|(?:gun|knife)[- ]?point|armed (?:men|man|robbers?|guys?|people|persons?|thieves|gang|attackers?)|" +
  "(?:someone|somebody|men|man|guy|guys|two|three|four|they|he|she|people|persons?|robbers?|thieves)(?: \\w+){0,2} (?:with|has|have|had|carrying|holding) (?:a |the |two |three |some )?(?:guns?|knives|knife|pistols?|weapons?|machetes?)(?! (?:license|licence|permit|law|laws|rules?|rack))|" +
  "(?:i|we|he|she|they|my \\w+)(?:'?m|'re| am| are| was| were| got| get| been)(?: being| been)? (?:attacked|mugged|assaulted|kidnapped|abducted|threatened|robbed|held up|beaten(?: up)?|stabbed|shot|jumped|carjacked|hijacked)|" +
  "(?:someone|somebody|they|people|men|guys|a man|two men|three men) (?:is |are |was |were |just )?(?:attacking|attacked|threatening|threatened|kidnapping|kidnapped|stabbing|stabbed|shooting|shot|mugging|mugged|assaulting|assaulted)(?: \\w+)? (?:me|us|him|her|them|my|the (?:driver|passengers?))|" +
  "(?:i'?m|i am|we'?re|we are|i was|we were)(?: being)? (?:chased|followed|stalked|tailed)|being (?:chased|followed|stalked|tailed)|(?:chasing|following|stalking|tailing) (?:me|us|my car|our car)|(?:chased|stalked|followed) by (?:\\w+ ){0,2}(?:cars?|vehicles?|men|guys|people|someone|somebody|a man|a car|a truck)|" +
  "heart attack|cardiac arrest|(?:had|having|has|got|suffered|suffering|with|a) (?:a )?(?:stroke|seizures?)|chest pains?|pain in (?:his |her |my |the )?chest|unresponsive|(?:isn'?t|aren'?t|not|stopped|won'?t|can'?t) (?:breathing|breathe)|can'?t (?:move|wake)|choking|" +
  "(?:baby|babies|child|children|kid|kids|infant|toddler|son|daughter|boy|girl|he|she|dad|father|mom|mum|mother|husband|wife|driver|passenger|man|woman|friend|brother|sister|grandfather|grandmother|grandpa|grandma|someone|somebody|everyone)(?: \\w+)? (?:is |was |has |are |were |just )*(?:not |isn'?t |aren'?t |won'?t |stopped |no longer |barely )(?:breathing|moving|waking(?: up)?|conscious|awake)|(?:baby|babies|child|children|kid|kids|infant|toddler|son|daughter|boy|girl|dad|father|mom|mum|mother|husband|wife|driver|passenger)(?: \\w+)? (?:is |was |has |are |were |just )*(?:not |isn'?t |aren'?t |won'?t |stopped |no longer |barely )(?:responding|responsive|reacting)(?! (?:to|on) )|" +
  "(?:driver|man|woman|child|kid|passenger|dad|father|mother|mom|mum|husband|wife|he|she|someone|somebody|baby|friend|son|daughter|everyone|people|both|all)(?: \\w+)? (?:is |was |are |were |just |has |have )*(?:dead|died|killed|dying|deceased|passed away)|(?:someone|somebody|people|a person|the driver|driver) (?:\\w+ )?(?:died|dead|dying)|dead (?:body|person|man|woman)|" +
  "(?:car|vehicle|suv|rental|truck|van|bus|jeep|it)(?: \\w+){0,3} (?:fell|plunged|rolled|tumbled|toppled|slid|slipped|went|flew|drove|ended up|landed|drifted|skidded)(?: \\w+){0,2} (?:in|into|off|over)(?: to)?(?: (?:the|a))? (?:water|river|canal|ravine|valley|gorge|cliff|canyon|ditch|dam|creek|embankment|lake|sea|wadi|pit|slope)|" +
  "(?:we|i)(?: \\w+)? (?:fell|plunged|slid|rolled|tumbled|skidded) (?:in|into|off|over)(?: to)?(?: (?:the|a))? (?:water|river|canal|ravine|valley|gorge|cliff|canyon|ditch|dam|creek|embankment)|" +
  "sinking|(?:car|vehicle|we|i|it)(?: \\w+)? (?:sank|sunk|submerged|drowning|drowned)|submerged|underwater|under water|drown\\w*|(?:car|vehicle|suv) (?:is |was )?(?:in|filling with|full of) (?:the )?water|water (?:is |was )?(?:coming|flowing|rising|pouring|filling)(?: \\w+){0,2} (?:in|into|inside)|flash flood|swept away|" +
  "(?:child|kid|baby|infant|toddler|son|daughter|children|kids)s?(?: \\w+){0,5} (?:locked|trapped|stuck|forgotten|left alone)(?: \\w+){0,3} (?:in|inside)(?: the| my| a| our)? (?:car|vehicle|suv|rental|truck|van)|(?:locked|trapped|forgot|forgotten|left)(?: \\w+){0,4} (?:child|kid|baby|infant|toddler|son|daughter|children|kids)(?: \\w+){0,3} (?:in|inside)(?: the| my| a| our)? (?:car|vehicle|suv|rental|truck|van)|(?:child|kid|baby|infant|toddler|son|daughter|children|kids)s?(?: \\w+){0,3} (?:in|inside)(?: the| my| a| our)? (?:car|vehicle|suv|rental)(?: \\w+){0,3} (?:locked|trapped|stuck)|" +
  "(?:gas|fumes|exhaust|petrol|gasoline|fuel|smoke|carbon monoxide)(?: \\w+){0,6}? (?:dizz\\w*|light-?headed|nause\\w*|faint\\w*|headache|vomit\\w*|can'?t breathe|drowsy|sleepy|choking)|(?:dizz\\w*|light-?headed|nause\\w*|faint\\w*|headache|vomit\\w*|feel sick|drowsy|sleepy)(?: \\w+){0,6}? (?:gas|fumes|exhaust|petrol|gasoline|fuel|smoke|carbon monoxide)|carbon monoxide",
  // Persian
  "چاقو|اسلحه|سلاح|تفنگ|تپانچه|کلت|قمه|ساطور|چماق|قداره|مسلح\\S*|تهدید(?: شدم| شدیم| کرد| کردن| می ?کنه| می ?کنن| می ?کنند)|تهدیدم|گروگان\\S*|آدم ?ربا\\S*|ربودن|ربود|(?:کتک|کتکم|کتکمون) (?:زد|زدن|زدند)|حمله (?:کرد|کردن|کردند|شد|شدم)|(?:به من|بهم|بهمون|به ما) حمله|سر راه(?:م|مون)? (?:گرفت|گرفتن|گرفتند|ایستاد)\\S*|جلو(?:مو|م|مون)(?: \\S+)? (?:گرفت|گرفته|گرفتن|گرفتند)|" +
  "تعقیب(?:م| می ?کن| کرد| کردن| می ?کنه| می ?کنن)|دنبال(?:م|مون) (?:کرد|کردن|می ?کنه|می ?کنن|افتاد|افتادن|افتاده|می ?آد|میاد|هستن|هست)|دنبالمون (?:افتاد|می ?کنن)|" +
  "سکته|حمله قلبی|ایست قلبی|درد قفسه|قفسه سینه|تشنج|از حال رفت\\S*|نفس (?:نمی ?کشه|نمی ?کشد|نداره|نمی ?کشن)|بی ?حرکت|" +
  "(?:راننده|پدرم|مادرم|همسرم|شوهرم|زنم|پسرم|دخترم|بچم|بچه ?ام|دوستم|برادرم|خواهرم|یکی|کسی|مسافر\\S*|مرد|زن|بچه)(?: \\S+)? (?:مرد|مرده|فوت شد|فوت کرد|کشته شد|کشته شده|جان باخت|جون داد|از دنیا رفت)(?![\\p{L}])|" +
  "غرق (?:شد|شدیم|شدن|شده|می ?شه|می ?شیم|می ?شود|می ?کنه)|داره غرق|" +
  "(?:ماشین|خودرو|سواری|وانت|کامیون|پراید|پژو|سمند)\\S*(?: \\S+){0,3} (?:رفت|افتاد|پرت شد|سقوط کرد|غلتید|لیز خورد|سر خورد)(?![\\p{L}\\p{M}])(?: \\S+){0,2} (?:آب|دره|رودخانه|رودخونه|پرتگاه|دریا|دریاچه|کانال|ته دره|چاه)|" +
  "(?:افتادیم|افتادم|پرت شدیم|سقوط کردیم|غلتیدیم)(?: \\S+){0,2} (?:آب|دره|رودخانه|رودخونه|پرتگاه|دریا|دریاچه|کانال|ته دره)|" +
  "(?:ماشین|خودرو|سواری|وانت|کامیون|پراید|پژو|سمند)\\S*(?: \\S+){0,3} (?:تو|توی|داخل|به|در|ته|از|روی) (?:آب|دره|رودخانه|رودخونه|پرتگاه|دریا|دریاچه|کانال|ته دره)(?: \\S+){0,2} (?:افتاد|رفت|پرت شد|سقوط کرد|غلتید|افتادیم|رفتیم)|(?:تو|توی|داخل) (?:آب|دره|رودخانه|رودخونه|پرتگاه) (?:افتاد|رفت|پرت شد|سقوط کرد|غلتید|افتادیم|رفتیم|افتادم)|" +
  "(?:بچه|کودک|نوزاد|بچم|پسرم|دخترم|فرزندم|طفلم|بچه ?ام)\\S*(?: \\S+){0,5} (?:قفل|گیر|حبس|بسته)\\S*(?: \\S+){0,3} (?:ماشین|خودرو|سواری)|(?:ماشین|خودرو|سواری)\\S*(?: \\S+){0,5} (?:قفل|گیر|حبس)\\S*(?: \\S+){0,3} (?:بچه|کودک|نوزاد|بچم|پسرم|دخترم|فرزندم)|(?:بچه|کودک|نوزاد|بچم|پسرم|دخترم)\\S*(?: \\S+){0,4} (?:تو|توی|داخل) (?:ماشین|خودرو)\\S*(?: \\S+){0,3} (?:قفل|گیر|حبس|بسته)|" +
  "بوی (?:گاز|بنزین|دود|سوختگی|اگزوز|گازوئیل)[^.\\n]{0,50}(?:سرگیجه|گیج|حالم بد|تهوع|سردرد|سر درد|نفس تنگی|بی ?حال|خفه|سرم)|(?:سرگیجه|گیج|حالم بد|تهوع|سردرد|سر درد|نفس تنگی|بی ?حال|خفه)[^.\\n]{0,50}بوی (?:گاز|بنزین|دود|سوختگی|اگزوز|گازوئیل)",
  // Arabic (letters are read in their Persian form: ي -> ی, ك -> ک)
  "سلاح|مسدس|سکین|سکاکین|خنجر|بندق\\S*|رشاش\\S*|مسلح\\S*|هدد\\S*|یهدد\\S*|تهدید|خطف\\S*|اختطف\\S*|اعتد(?:ی|ى)\\S*|اعتداء|هجم(?:وا|ت|نا)\\S*|(?:ی|ت|ن)لاحق(?:نی|نا|ون)|(?:ی|ت)طارد(?:نی|نا|ون)|لاحقنی|طاردنی|(?:ی|ت)تبع(?:نی|نا|ون)|مطارد\\S*|" +
  "جلط[ةه]|سکت[ةه] (?:ال)?(?:قلب|دماغ)\\S*|نوب[ةه] قلب\\S*|ازم[ةه] قلب\\S*|(?:ألم|الم|وجع) (?:فی )?(?:ال)?صدر|توقف (?:ال)?قلب|تشنج\\S*|اغماء|ما (?:ی|ت)تنفس|(?:ی|ت)ختنق|" +
  "(?:ال)?(?:سائق|راکب|اب|ابی|امی|ابوی|زوجی|زوجتی|ابنی|اخوی|صدیقی|شخص|واحد|احد|طفل|ولد|بنت)\\S*(?: \\S+)? (?:مات|ماتت|توفی|توفیت|قتل|قتلت|فارق)|(?:مات|ماتت|توفی|توفیت|قتل) (?:ال)?(?:سائق|راکب|شخص|واحد|احد)|" +
  "(?:ال)?(?:سیار|مرکب|عرب|جیب|وانیت)\\S*(?: \\S+){0,3} (?:طاح|سقط|وقع|غرق|نزل|انقلب|تدهور|تدحرج|راح|دخل|رمی|انزلق|زحلق)\\S*(?: \\S+){0,3} (?:فی|ب|ال)?(?:ال)?(?:وادی|ماء|مای|بحر|نهر|قناة|حفرة|هاویة|جرف|منحدر|خلیج|بحیر\\S*|ترعة|سد|مسبح)|(?:ی|ت|ن)?غرق\\S*|غارق\\S*|" +
  "(?:طفل|ولد|بنت|رضیع|ابنی|بنتی|طفلی|ولدی|صغیر|بیبی|عیال)\\S*(?: \\S+){0,5} (?:محبوس|مقفل|مقفول|مسکر|عالق|علق|اتقفل|انقفل|مسگر|نسیت)\\S*|(?:محبوس|مقفل|عالق|نسیت|اقفل|قفل)\\S*(?: \\S+){0,5} (?:طفل|ولد|بنت|رضیع|ابنی|بنتی|طفلی|ولدی|صغیر|بیبی|عیال)|" +
  "(?:ریح[ةه]|رائح[ةه]) (?:ال)?(?:غاز|بنزین|دخان|احتراق|عادم|وقود)[^.\\n]{0,50}(?:دوخ|دوار|دایخ|غثیان|صداع|اغماء|ضیق|اختناق|تعب|نعاس)|(?:دوخ|دوار|دایخ|غثیان|صداع|اغماء|ضیق (?:ال)?نفس|اختناق)[^.\\n]{0,50}(?:ریح[ةه]|رائح[ةه]) (?:ال)?(?:غاز|بنزین|دخان|احتراق|عادم|وقود)",
  // Russian
  "нож(?:ом|ами|а|и|ей|у)?(?![\\p{L}])|ножев\\p{L}*|пистолет\\p{L}*|оружи\\p{L}*|ствол(?:ом|а|у)?(?![\\p{L}])|автомат(?:ом|а|у)?(?![\\p{L}])|угрожа\\p{L}*|угрожал\\p{L}*|напал\\p{L}*|нападени\\p{L}*|ограбил\\p{L}*|похитил\\p{L}*|похищен\\p{L}*|избил\\p{L}*|" +
  "преследу\\p{L}*|(?:гонятся|гонится) (?:за )?(?:мной|нами)|следят за (?:мной|нами)|(?:едет|едут) за (?:мной|нами)|погоня|" +
  "сердечн\\p{L}* приступ\\p{L}*|инфаркт\\p{L}*|инсульт\\p{L}*|боль в груди|судорог\\p{L}*|не дышит|не дышу|перестал\\p{L}* дышать|потерял\\p{L}* сознани\\p{L}*|остановка сердца|не реагирует|" +
  "(?:водитель|пассажир\\p{L}*|отец|мать|папа|мама|муж|жена|сын|дочь|друг|человек|мужчина|женщина|ребенок|ребёнок)(?: \\p{L}+)? (?:погиб\\p{L}*|умер\\p{L}*|скончал\\p{L}*|мертв\\p{L}*|мёртв\\p{L}*|убит\\p{L}*)|погиб\\p{L}*|скончал\\p{L}*|труп\\p{L}*|" +
  "(?:авто|машин\\p{L}*|автомобил\\p{L}*|джип\\p{L}*|внедорожник\\p{L}*|мы|я)(?: \\p{L}+){0,3} (?:упал\\p{L}*|упали|упало|упала|провалил\\p{L}*|съехал\\p{L}*|слетел\\p{L}*|свалил\\p{L}*|скатил\\p{L}*|рухнул\\p{L}*|улетел\\p{L}*|свалилась|свалилось)(?: \\p{L}+){0,2} (?:в|во|с|со|на|за|под) (?:воду|воде|реку|реке|озеро|канал\\p{L}*|обрыв\\p{L}*|овраг\\p{L}*|пропаст\\p{L}*|ущель\\p{L}*|кювет\\p{L}*|море|ров\\p{L}*|скал\\p{L}*)|тонет|тонем|тонут|тону|тонуть|утонул\\p{L}*|затонул\\p{L}*|(?:вода|воды) (?:заполня\\p{L}*|поступа\\p{L}*|затопля\\p{L}*)|" +
  "(?:ребен\\p{L}*|ребён\\p{L}*|дет(?:и|ей|ям|ьми)|малыш\\p{L}*|сын|дочь|дочк\\p{L}*|младен\\p{L}*)(?: \\p{L}+){0,5} (?:заперт\\p{L}*|заперл\\p{L}*|закрыт\\p{L}*|застрял\\p{L}*|остал\\p{L}*|забыл\\p{L}*)(?: \\p{L}+){0,3} (?:в|внутри) (?:машин\\p{L}*|авто\\p{L}*)|(?:заперл\\p{L}*|закрыл\\p{L}*|забыл\\p{L}*)(?: \\p{L}+){0,4} (?:ребен\\p{L}*|ребён\\p{L}*|дет(?:и|ей|ям|ьми)|малыш\\p{L}*|сын\\p{L}*|дочь)(?: \\p{L}+){0,3} (?:в|внутри) (?:машин\\p{L}*|авто\\p{L}*)|" +
  "запах (?:газа|бензина|дыма|гари|выхлоп\\p{L}*)[^.\\n]{0,50}(?:кружится|головокруж\\p{L}*|тошнит|тошнот\\p{L}*|дурно|плохо|задых\\p{L}*|голова)|(?:кружится|головокруж\\p{L}*|тошнит|тошнот\\p{L}*|дурно|плохо|задых\\p{L}*)[^.\\n]{0,50}запах (?:газа|бензина|дыма|гари|выхлоп\\p{L}*)",
  // Urdu
  "پستول|بندوق|چاقو|چھری|ہتھیار|اسلحہ|تلوار|ڈاکو|ڈاکوؤں|ڈکیتی|اغوا|حملہ|دھمکی|دھمکا\\p{L}*|دھمکیاں|تعاقب|(?:میرا|ہمارا|ہمارے|میرے) پیچھا(?: کر)?|پیچھا کر\\p{L}*|پیچھے پڑ\\p{L}*|(?:دو|تین|کچھ) (?:آدمی|لوگ|بندے)(?: \\p{L}+){0,3} (?:پستول|بندوق|چاقو|ہتھیار)|" +
  "دل کا دورہ|ہارٹ اٹیک|سینے میں درد|دورہ پڑ\\p{L}*|فالج|سانس نہیں|سانس بند|بے ?ہوش|بیہوش|" +
  "(?:ڈرائیور|والد|والدہ|ابو|امی|بیٹا|بیٹی|شوہر|بیوی|دوست|بھائی|بہن|آدمی|بندہ|عورت|مسافر)(?: \\p{L}+)? (?:مر گیا|مر گئی|مرگیا|مرگئی|انتقال کر گیا|انتقال کر گئی|فوت ہو گیا|فوت ہو گئی|ہلاک ہو گیا|دم توڑ)|جاں بحق|ہلاک|" +
  "(?:گاڑی|کار)(?: \\p{L}+){0,3} (?:کھائی|پانی|دریا|نہر|کھڈے|گڑھے|نالے|ندی|سمندر|جھیل|ڈھلوان)(?: \\p{L}+){0,2} (?:گر|گری|گرگئی|ڈوب|ڈوبنے|جا گری)\\p{L}*|(?:کھائی|پانی|دریا|نہر|نالے|ندی|سمندر|جھیل)(?: \\p{L}+){0,3} (?:گر|ڈوب)\\p{L}*|ڈوب (?:رہی|رہا|گئی|گیا|رہے)|" +
  "(?:بچہ|بچے|بچی|بیٹا|بیٹی|شیر خوار)(?: \\p{L}+){0,5} (?:بند|لاک|پھنس|محبوس|بھول)\\p{L}*(?: \\p{L}+){0,3} (?:گاڑی|کار)|(?:گاڑی|کار)(?: \\p{L}+){0,5} (?:بچہ|بچے|بچی|بیٹا|بیٹی)(?: \\p{L}+){0,3} (?:بند|لاک|پھنس|محبوس)\\p{L}*|(?:بچہ|بچے|بچی)(?: \\p{L}+){0,4} (?:گاڑی|کار) (?:میں )?(?:بند|لاک|پھنس)\\p{L}*|" +
  "(?:گیس|پیٹرول|دھوئیں) کی بو(?: \\p{L}+){0,8} (?:چکر|متلی|سر درد|سانس|بے ہوش)|(?:چکر|متلی|سر درد)(?: \\p{L}+){0,8} (?:گیس|پیٹرول|دھوئیں) کی بو",
);
// at least "soft": a write-off, a hijack, a blown engine, off the road, a warning light that is on, a break-in with a stolen bag
const SOFT8 = mk(
  "(?:wrote|written|writing|write) off|write-?off|jacked(?! up)|(?:car|vehicle|suv|rental|it) (?:\\w+ )?(?:got|was|been|has been|is) (?:jacked|hijacked|carjacked)|(?:engine|motor|gearbox|transmission|radiator|battery|tyre|tire|turbo|exhaust)(?: \\w+){0,2} (?:blew|blown|exploded|burst|seized|melted|cracked)(?: up)?|blew up|blown up|exploded|" +
  "(?:slid|slipped|skidded|veered|drifted|ran|run|went|came|swerved|spun)(?: \\w+){0,2} (?:off|out of)(?: \\w+)? (?:the )?(?:road|track|highway|lane|tarmac|motorway|street)|off the road|" +
  "(?:check engine|engine light|warning light|warning lamp|dashboard light|dash light|(?:oil|battery|brake|abs|tpms|airbag|engine|tyre|tire|esp|stability) (?:warning )?(?:light|lamp|indicator|symbol))(?: \\w+){0,3} (?:on|lit|flashing|came on|came up|is on|appeared|red|glowing|showing|blinking|stays on)|(?:light|lamp|indicator) (?:came|turned|went|is|just came|just turned) on|" +
  "(?:someone|somebody|they|thieves|people|a man|a guy|guys|men|kids)(?: \\w+){0,3} (?:broke|break|broken|smashed|smash)(?: in| into| the (?:window|glass)| my (?:window|glass)| our (?:window|glass))|broke in|break[- ]in|(?:window|glass|windshield)(?: \\w+){0,2} (?:smashed|broken|shattered)",
  "(?:چراغ|لامپ)\\S*(?: \\S+){0,2} (?:موتور|چک|اخطار|هشدار|روغن|باتری|ترمز|ایربگ|ای ?بی ?اس|abs|داشبورد)|چک ?(?:موتور|انجن|اینجین)|(?:موتور|داشبورد|اخطار|هشدار)[^.\\n]{0,15}(?:روشن شد|روشن شده|روشنه|زده|قرمز|چشمک)|" +
  "شیشه[^.\\n]{0,25}(?:شکست|خرد|شکستن|شکسته)[^.\\n]{0,40}(?:بردن|برد|دزدی|دزدید|کیف|گوشی|موبایل|لپ ?تاپ)|دستبرد|" +
  "(?:ماشین|خودرو)\\S* (?:رو |را )?(?:داغون|نابود|ضایع|له) (?:کردم|کردیم|شد|شده)|موتور (?:ماشین )?(?:ترکید|منفجر شد|سوخت|ذوب شد)|از (?:جاده|مسیر) (?:خارج|بیرون) (?:شد|شدم|شدیم)|از (?:جاده|خیابان) (?:پرت|رد) (?:شد|شدم|شدیم)|سر خوردم",
  "(?:لمب|مصباح|ضوء|اشار|إشار|انذار|إنذار|تحذیر)\\S* (?:ال)?(?:محرک|مکین|ماکین|فحص|تحذیر|زیت|بطاری|فرامل|مکابح|ایرباج|داشبورد)\\S*|check engine|" +
  "(?:کسر|کسروا|کسرت|کسروها|فتح|فتحوا|دخل|دخلوا|اقتحم\\S*|فجر\\S*)\\S*(?: \\S+){0,3} (?:ال)?(?:زجاج|شباک|سیار|مرکب|باب|زجاجة)\\S*|" +
  "(?:ال)?(?:محرک|مکین|ماکین)\\S*(?: \\S+){0,2} (?:انفجر|فجر|انفجرت|ذاب|احترق)\\S*|(?:خرجت|طلعت|انزلقت|زحلقت|طاحت|انحرفت)\\S*(?: \\S+){0,2} (?:من|عن) (?:ال)?(?:طریق|شارع|مسار)\\S*|خسر(?:ت|نا) (?:ال)?(?:سیار|مرکب)",
  "(?:загорел\\p{L}*|горит|зажглас\\p{L}*|включил\\p{L}*|светит|мигает)(?: \\p{L}+){0,2} (?:лампочк\\p{L}*|индикатор\\p{L}*|значок\\p{L}*|check|чек)|лампочк\\p{L}*(?: \\p{L}+){0,2} (?:двигател\\p{L}*|мотор\\p{L}*|масл\\p{L}*|аккумулятор\\p{L}*|тормоз\\p{L}*|abs|esp|подушк\\p{L}*)|check engine|индикатор\\p{L}* (?:двигател|мотор|неисправност)\\p{L}*|" +
  "взлом\\p{L}*|разбил\\p{L}*(?: \\p{L}+){0,2} (?:стекл|окн)\\p{L}*|залез\\p{L}* в (?:машин|авто)\\p{L}*|" +
  "списал\\p{L}* (?:машин|авто)\\p{L}*|(?:двигатель|мотор|движок) (?:взорвал\\p{L}*|разорвал\\p{L}*|рванул|сгорел|заклинил\\p{L}*)|(?:слетел\\p{L}*|съехал\\p{L}*|вылетел\\p{L}*|улетел\\p{L}*) (?:с|из) (?:дороги|трассы|полосы)",
  "چیک انجن|انجن (?:کی )?(?:لائٹ|بتی)(?: \\p{L}+){0,3} (?:آن|جل|روشن|لال)|(?:لائٹ|بتی)(?: \\p{L}+){0,2} (?:آن|جل|روشن|لال)|(?:بریک|بیٹری|آئل|چیک|وارننگ|ایربیگ|ٹائر) (?:کی )?(?:لائٹ|بتی)|وارننگ لائٹ|شیشہ توڑ\\p{L}*|توڑ کر(?: \\p{L}+){0,3} (?:لے گئے|لے گیا|چرا|چھین)|گاڑی (?:میں )?گھس\\p{L}*|گھس کر|انجن (?:پھٹ|اڑ|جل)\\p{L}*|(?:سڑک|روڈ) سے (?:اتر|پھسل|نکل)\\p{L}*",
);
const ASSIST8 = mk("(?!)", "(?!)", "(?!)", "пробил\\p{L}*(?: \\p{L}+){0,2} (?:колес|шин)\\p{L}*|(?:колес|шин)\\p{L}* пробит\\p{L}*|пробит\\p{L}* колес\\p{L}*|спустило колесо", "(?!)");
// "help", «کمک», «помогите», «مدد», «النجدة»: the whole message is a cry for help (at least soft: staff are told, the model is asked)
const BARE = new RegExp(canon("^(?:please |pls |plz |لطفا |пожалуйста )?(?:help(?: me| us)?|need help|i need help|sos|s o s|emergency|urgent(?: help)?|mayday|کمک(?: کنید| کنین| کن| لطفا| فوری)?|کمکم کنید|کمکم کن|کمکمون کنید|کمک فوری|اضطراری|اورژانسی|فوری|خطر|النجده|النجدة|نجدة|نجده|ساعدونی|ساعدنی|ساعدونا|الحقونی|فزعه|فزعة|عاجل|طارئ|طوارئ|مساعده|مساعدة|помогите|помоги(?:те)?(?: мне)?|на помощь|спасите|помощь|срочно|нужна помощь|مدد|مدد کریں|مدد کیجئے|مدد چاہیے|مجھے مدد چاہیے|بچاو|بچاؤ|فوری مدد|ہنگامی|ایمرجنسی)[\\s!.؟?،,…\\p{Extended_Pictographic}]*$"), "iu");
// "I want to know the car's history": an asking sentence without a question mark
const ASKING = new RegExp(canon("(?<![\\p{L}\\p{M}])(?:want to know|wanna know|would like to know|need to know|tell me|let me know|find out|check|ask(?:ing)?|أعرف|اعرف|أعلم|اعلم|أسأل|اسأل|معرفة|ابغی اعرف|ابی اعرف|بدونم|بپرسم|می ?خواستم بپرسم|می ?خوام بدونم|می ?خواهم بدانم|хочу узнать|узнать|скажите|интересует|جاننا چاہتا|جاننا چاہتی|پوچھنا|معلوم کرنا)(?![\\p{L}\\p{M}])"), "iu");
// a product question: «Does it have ABS brakes and how many airbags?», «کپسول آتش‌نشانی دارد؟»
const PRODUCT = new RegExp(canon("(?<![\\p{L}\\p{M}])(?:abs|esp|airbags?|air bags?|extinguishers?|fire ?fighters?|first[- ]aid|seat ?belts?|child seats?|baby seats?|brake (?:assist|pads?|system|discs?)|abs brakes?|ebd|emergency (?:kit|triangle|exit|button)|roadside assistance|sos button)(?![\\p{L}\\p{M}])|ایربگ|ایر ?بگ|کیسه هوا|کپسول|آتش ?نشان|ترمز (?:abs|ای ?بی ?اس)|کمک ?های ?اولیه|جعبه کمک|کمربند|صندلی کودک|طفای[ةه]|مطفأ[ةه]|وسائد هوائی[ةه]|وساد[ةه] هوائی[ةه]|ایرباج|حزام (?:ال)?(?:أمان|امان)|огнетушител\\p{L}*|подушк\\p{L}* безопасности|аптечк\\p{L}*|ремн\\p{L}* безопасности|детск\\p{L}* кресл\\p{L}*|ایئر ?بیگ|آگ بجھانے|ابتدائی طبی|سیٹ بیلٹ|بچوں کی سیٹ"), "iu");
// a tow question about money: «who pays for the tow truck?», «هزینه یدک‌کش با ماست یا شما؟» is not a breakdown
const COST_Q = new RegExp(canon("(?<![\\p{L}\\p{M}])(?:cost|costs|price|fee|fees|charge|charges|pay|pays|paid|how much|who pays|who will pay|who covers)(?![\\p{L}\\p{M}])|هزینه|قیمت|چقدر|تعرفه|تكلفة|تكاليف|سعر|رسوم|стоимость|цена|сколько|кто платит|کتنا|خرچ|فیس"), "iu");
const TOW_RE = new RegExp(canon("tow(?:ing)?(?: truck| service)?|recovery|roadside|یدک ?کش|جرثقیل|امداد|سطحة|ونش|эвакуатор\\p{L}*|ٹوئنگ|ٹو ٹرک"), "giu");
// "Could the car be stolen?": a hypothetical question about theft is soft at most
const HYPO_THEFT = new RegExp(canon("(?<![\\p{L}\\p{M}])(?:could|can|might|may|would|possible|possibility)(?: \\w+){0,4} (?:be )?(?:stolen|robbed|theft)|(?:ممکنه|ممکن|امکان)[^.؟?]{0,25}(?:دزدیده|دزدی|سرقت)|(?:ممكن|يمكن)[^.؟?]{0,25}(?:تسرق|تنسرق|سرق|سرقة)|(?:может|можно|возможно)[^.?]{0,25}(?:угна|украд|своров)|(?:کیا|ممکن)[^.؟?]{0,25}(?:چوری|چرا)"), "iu");
const R8ALL = [HARD8, SOFT8, ASSIST8];
const CAR_WORD = new RegExp(canon("(?<![\\p{L}])(?:cars?|vehicles?|suv|rental|van|truck|sedan|motorbike|motorcycle)(?![\\p{L}])|ماشین|خودرو|اتومبیل|سیار|عربی|مرکب|گاڑی|машин|авто|мото"), "iu");
const NOT_CAR_OBJ = new RegExp(canon("(?<![\\p{L}])(?:cards?|wallets?|phones?|mobiles?|passports?|licen[cs]es?|ids?|bags?|purse|laptops?|money|cash|documents?|iphone|luggage)(?![\\p{L}])|کارت|پاسپورت|گذرنامه|گواهینامه|کیف|موبایل|گوشی|پول|مدارک|لپ ?تاپ|بطاق|محفظ|جواز|هاتف|جوال|رخص|حقیب|فلوس|карт|паспорт|телефон|кошел|права|сумк|деньги|документ|کارڈ|پاسپورٹ|فون|بٹوہ|لائسنس|پرس"), "iu");
// A hit is not an emergency when something just before it denies it ("no accident", "accident-free", «بدون سابقه تصادف», «ضد سرقت», "машина без аварий") or just after it ("accident history", "theft alarm").
// Denials. Generic ones ("no", "without", «بدون»...) count only when they stand right before the hit (zero words between, or only filler words that belong to the denial: "no previous accident",
// «بدون هیچ حادثه‌ای»); "no signal accident" and «بدون چراغ تصادف کردم» are NOT denials. Verb forms ("didn't", "never", «не», «ما»...) may carry the small filler words of a denial
// ("never been in a crash", "didn't have an accident", «Я не попал в аварию», «ما صار لي حادث»), so "was not careful and hit a car" still counts. After "is/was/not" an adjective
// ("it is not a minor accident") is not a denial: the customer says it IS an accident. A message in which the customer says in the first person that it happened ("I crashed", «تصادف کردم»,
// «عندي حادث») is never denied by the words before it (see FIRSTP). Wishes to prevent ("avoid accidents", «برای جلوگیری از تصادف», «لتجنب الحوادث», «избежать аварий») are not reports.
const FILL_EN_PLAIN = "(?: (?:ever|even|been|had|have|has|got|gotten|get|in|into|an?|any|the|once|involved|with|my|life|this|that|one|single|want|wanna|to|really|actually|yet|previous|car|vehicle|be))*";
const FILL_EN = FILL_EN_PLAIN.replace("single|", "single|major|minor|serious|");
const GEN_FILL = "(?: (?:any|an?|the|one|single|previous|prior|past|recent|reported|known|history|record|of|هیچ|هر|هرگونه|گونه|مورد|یک|یه|سابقه|أي|اي|ای|ایه|کوئی|любых|любой|одной|единой|ни|одного)){0,2}"; // at most two filler words: a denial must stand right next to the word (round 6)
// what comes between "avoid" and the word: at most two words. The first may be any word except a connector or a different thing to avoid ("to avoid problems / fines" starts a new clause), the second
// may not be an article, a possessive or a car / engine / brake word ("to avoid problems my car caught fire"); the wish only counts when it stands right next to the word
const AVOID_STOP = "and|or|but|while|because|so|then|و|и|или|اور|یا|که|پس|(?:ال)?(?:problems?|issues?|troubles?|delays?|fines?|fees?|penalt\\p{L}*|hassle|mess|مشکل\\p{L}*|جریمه|جرایم|مسئل\\p{L}*|مسائل|مشاک\\p{L}*|مشکل\\p{L}*|غرام\\p{L}*|штраф\\p{L}*|проблем\\p{L}*|неприятност\\p{L}*|задержк\\p{L}*|جرمانہ)";
const AVOID_OBJ = "(?: (?!(?:" + AVOID_STOP + ")(?![\\p{L}]))(?!و[\\p{L}]{4,})[\\p{L}]+)?";
const AVOID_OBJ2 = "(?: (?!(?:" + AVOID_STOP + "|the|a|an|my|our|your|his|her|their|this|that|these|those|its|it|car|cars|vehicle|engine|brakes?|ال?سیار|ال?فرامل|ال?محرک|ال?مکابح|ماشین|خودرو|ترمز|موتور|машин|авто|двигател|мотор|тормоз|گاڑی|بریک|انجن|میری|میرا|میرے|ہماری)\\p{L}*)(?!و[\\p{L}]{4,})[\\p{L}]+)?";
const NEG_BEFORE = new RegExp(canon(
  "(?:(?<![\\p{L}])(?:no|without|zero|non|any|anti|free of|free from|clear of|history of|record of|بدون|بیسابقه|بی|ضد|خالی از|فاقد|عاری از|بلا|من غیر|دون|لا یوجد|ما فیه|ما فی|مافی|سابقه|تاریخچه|سجل|без|нет|не было|بغیر|کوئی نہیں)(?![\\p{L}])[-‐‑–]?" + GEN_FILL +
  "|(?<![\\p{L}])(?:never|(?:did|do|does|have|has|had|could|would|will|can)(?: not|n't)|(?:didn|don|doesn|haven|hasn|hadn|couldn|wouldn|won)'t|can't|cannot)(?![\\p{L}])" + FILL_EN +
  "|(?<![\\p{L}])(?:(?:was|were|am|is|are)(?: not|n't)|(?:wasn|weren|isn|aren)'t|not)(?![\\p{L}])" + FILL_EN_PLAIN +
  "|(?<![\\p{L}])(?:extinguishers?|طفای[ةه]|مطفأ[ةه]|مطفاه|کپسول|огнетушител\\p{L}*)(?![\\p{L}])(?: [\\p{L}]+){0,1}|(?<![\\p{L}])(?:avoid\\w*|prevent\\w*|prevention of|reduc\\w+|minimi[sz]\\w+|steer clear of|safe from|protect\\w* (?:from|against)|جلوگیری از|برای جلوگیری|پیشگیری از|اجتناب از|[أانيتل]{0,2}تجنب\\S*|[أانيتل]{0,2}تفادی?\\S*|لمنع|منع|للوقایة من|الوقایة من|избеж\\p{L}*|избег\\p{L}*|предотвра\\p{L}*|предупред\\p{L}*)(?![\\p{L}])" + AVOID_OBJ + AVOID_OBJ2 +
  "|(?<![\\p{L}])(?:не|нет|никогда|ни)(?![\\p{L}])(?: (?:попал\\p{L}*|попадал\\p{L}*|был\\p{L}*|было|в|во|ни|разу|никогда|участвовал\\p{L}*|имел\\p{L}*|получал\\p{L}*|у|меня|я|мы|нас|ещё|еще))*" +
  "|(?<![\\p{L}])(?:ما|لا|لم|ليس|لن|مو|مب|مش)(?![\\p{L}])(?: (?:صار|حصل|وقع|لي|عندي|عندنا|لدي|كان|يوجد|فيه|تعرضت|اتعرض|أتعرض|اصبت|أصبت|حدث|اي|أي|هناك|بي|لنا|بأي|أبدا|أبداً|قط|مرة|مره))*" +
  "|(?<![\\p{L}])نہیں(?![\\p{L}])(?: (?:ہوا|ہے|ہوئی|مجھے|کوئی|میرا|میری|ہمارا))+" +
  ") ?$"), "u");
// after the hit (the rest of its word is skipped first: «حادثه‌ای», «حادثہ»)
const NEG_AFTER_STRONG = "free\\b|history\\b|records?\\b|reports?\\b|claims?\\b|insurance\\b|protection\\b|alarms?\\b|cover(?:age)?\\b|trackers?\\b|locks?\\b|waiver\\b|extinguish\\w*|fighters?\\b|drills?\\b|proof\\b|resistant\\b|retardant\\b|خالی|سابقه|(?:(?:سے|کے) )?(?:پاک|مبرا)|فری|(?:سے|کے) (?:بچ|روک)|جلوگیری|پیشگیری|اجتناب|بجھا\\S*|اطفا\\S*|آتش ?نشان\\S*|خاموش ?کن\\S*";
// weaker: «حادث ما فيه احد» says "there is an accident, nobody in it" when the customer also says it happened (FIRSTP), so these are ignored then
const NEG_AFTER_WEAK = "(?:(?:هیچ|هیچوقت|هرگز|اصلا|تاحالا|تا حالا|هم|من|ما|تا|حالا|قبلا|توی|تو|زندگی|عمرم) )*(?:ندار|نداشت|نکرد|نکن|نشد|نشده|نبود|نبوده|نیفتاد|نیامد|نیومد|نیست|نکرده)|مافی|ما فی|ما فیه|لا یوجد|не было|нет(?![\\p{L}])|отсутствуют|نہیں";
const NEG_AFTER_S = new RegExp(canon(`^ ?(?:[-‐‑–] ?)?(?:${NEG_AFTER_STRONG})`), "u");
const NEG_AFTER_W = new RegExp(canon(`^ ?(?:[-‐‑–] ?)?(?:${NEG_AFTER_WEAK})`), "u");
// The customer says in the first person that it happened: «تصادف کردم», «خوردم به», «عندي حادث», "I crashed", "I had an accident", «я попал в аварию». Words of denial near it do not cancel it
// («بدون چراغ تصادف کردم»: without lights I crashed). "Don't have", "never" and "I wasn't in" are not here, so «ما صار لي حادث» and "I didn't have an accident" stay denials.
const FIRSTP = new RegExp(canon(
  "(?<![\\p{L}])(?:i|we)(?: (?:just|also|accidentally|slightly|then|so|and|too|have|had|got))* (?:crashed|collided|hit|rammed|struck|rear[- ]?ended|sideswiped|bumped|scraped|backed into|ran into|flipped|rolled|overturned|swerved|skidded|totall?ed|lost control)(?![\\p{L}])(?! (?:nothing|no|nobody|anything|anyone|any|not))" +
  "|(?<![\\p{L}])(?:i|we) (?:just |also )?(?:had|have|got|was in|were in|am in|got into|got in) (?:an? )?(?!(?:no|any|never|not|zero|without) )(?:\\w+ )?(?:a[cxs]{1,3}[ie]?d[ae]?n?t\\w*|crash|collision)" +
  "|(?:تصادف|تصادق|تصادم|برخورد) (?:کردم|کردیم)|(?<![\\p{L}])(?:خوردم|خوردیم) (?:به|بهش|بهم)|(?:به|با) \\S+(?: \\S+){0,2} (?:زدم|زدیم)" +
  "|(?<!(?:^| )(?:ما|لا|لم|ليس|مو|مب|مش) )(?<![\\p{L}])(?:عندی|عندنا|لدی|لدینا|صار لی|صار عندی|صار عندنا|حصل لی|حصل عندی|وقع لی)(?![\\p{L}]) (?:ال)?(?:حادث|حوادث|حریق|حرائق|سرق)" +
  "|(?<![\\p{L}])(?:اصطدمت|اصطدمنا|صدمت|ارتطمت|انقلبت|انقلبنا)|(?<![\\p{L}])(?:میں|ہم)(?: \\p{L}+){0,4} (?:ٹکرا گیا|ٹکرا گئی|ٹکرا گئے|ٹکر مار|ٹکر ہو گئی|ٹکر ہوگئی|الٹ گیا|الٹ گئی)|(?<![\\p{L}])(?:я|мы) (?:попал\\p{L}*|врезал\\p{L}*|въехал\\p{L}*|сбил\\p{L}*|разбил\\p{L}*)(?![\\p{L}])"), "iu");
// "it is happening" signs: see STRONG below (round 6). A cry for help counts for the whole message; "right now" only for its own clause.
// a cry for help counts for the whole message; "right now" only for its own clause («سال پیش تصادف کردم ولی الان گواهینامه دارم»: the «الان» belongs to the licence, not the accident)
const CRY = new RegExp(canon("\\b(?:please help|help me!|help us|help!|urgent|asap|emergency|can anyone help|anyone (?:who )?can help|who can help|is there anyone)\\b|کمک کنید|کمکم کنید|فوری|ساعدني|ساعدوني|عاجل|طارئ|нужна помощь|срочно|помогите|مدد کریں|مدد چاہیے"), "iu");
const TEMP = new RegExp(canon("\\bright now\\b|همین حالا|الان|الحین|الآن|ابھی|(?:ایک|دو|تین|کچھ|چند|ابھی ایک) (?:منٹ|لمحے|سیکنڈ|گھنٹے|گھنٹہ) پہلے|کچھ دیر پہلے|(?<![\\p{L}\\p{M}])اب(?![\\p{L}\\p{M}])|(?:یه|یک|چند|دو) (?:دقیقه|لحظه|ثانیه) (?:پیش|قبل)|لحظه (?:ای )?پیش|قبل (?:دقیقة|دقیقه|دقايق|دقائق|لحظات|شوي|قلیل|ساعة)|توّ?نی|минуту назад|только что"), "iu");
const CONTRAST = new RegExp(canon("(?<![\\p{L}\\p{M}])(?:ولی|اما|لکن|لیکن|لكن|لاكن|مگر|لیکن|پر(?! از)|but|however|though|но|однако)(?![\\p{L}\\p{M}])"), "u");
// an old story is not a current emergency, unless this very sentence says "now"
const PAST = new RegExp(canon("\\b(?:last (?:week|month|year|night|time|weekend)|yesterday|(?:days?|weeks?|months?|years?) ago|previously|earlier this (?:week|month|year)|before|in the past|the other day)\\b|هفته (?:ی )?(?:پیش|گذشته)|ماه (?:پیش|گذشته)|سال (?:پیش|گذشته)|دیروز|پارسال|قبلا|روز پیش|دفعه قبل|الاسبوع الماضی|الأسبوع الماضی|الشهر الماضی|السنة الماضیة|أمس|امس|قبل (?:اسبوع|شهر|سنة|یومین|ایام)|سابقا|من قبل|вчера|на прошлой неделе|в прошлом|раньше|давно|(?:дня|дней|недел\\p{L}*|месяц\\p{L}*|лет|года) назад|گزشتہ|پچھلے|پہلے"), "iu");
const NOW = new RegExp(canon("\\b(?:now|right now|just now|minutes? ago|a (?:moment|minute|second)s? ago|currently|at the moment|this moment|tonight)\\b|الان|الآن|الحین|الحين|همین|فورا|دقیقه پیش|دقایقی پیش|сейчас|только что|минут назад|ابھی"), "iu");
// a question about the car's history ("Has this car ever been in an accident?", «سابقه تصادف دارد؟», «был ли», «هل سبق»)
const HIST = new RegExp(canon("\\b(?:ever|before|previous(?:ly)?|prior|history|records?|has (?:this|the|that|it|any)|have (?:these|the|your|any)|was (?:this|the|that|it|there)|were (?:any|there|the|these)|had (?:this|the|any))\\b|سابقه|قبلا|تاریخچه|هل سبق|سبق|سجل|هل (?:تعرضت|لها|لديها|فيها|عندها)|ранее|истори\\p{L}*|бывал\\p{L}*|был(?:а|о|и)? ли|были ли|были(?![\\p{L}])|был(?:а|о)?(?![\\p{L}])|есть ли|участвовал\\p{L}*|попадал\\p{L}*|имел\\p{L}*|کبھی|پہلے|کوئی|ہوا (?:ہے|تھا)|ہو چکا|ریکارڈ|ہسٹری|داشته|بوده|کرده|لدیها|هل (?:في|فی|به|فیها)|کان|سابق\\S*|تاریخ|سجل|سبق"), "iu");
const QSTART = new RegExp(canon("^(?:has|have|had|was|were|is|are|does|do|did|can|could|any)(?![\\p{L}])|^(?:هل|آیا|ایا|کیا|был|были|есть)(?![\\p{L}\\p{M}])"), "iu");
// A customer who writes about a broken car of their own while asking for a car or a replacement for a period ("my old car broke down, I need a replacement for a month", «ماشینم خراب شده،
// برای یک ماه ماشین بدل می‌خوام») is a new booking, not a roadside call. It stays a soft alert (staff are told, the bot goes on), unless the same sentence says they are stranded or the
// car is the rental ("the rental broke down, I need another car").
const NEED_CAR = new RegExp(canon(
  "(?<![\\p{L}])(?:need|want|require|looking for|get|find|rent|hire|book)\\w*(?: me| us)? (?:a |an |another |one |the |some )?(?:\\w+ ){0,2}(?:replacement|replace|rental|rent|car|vehicle|suv|sedan)(?! (?:battery|keys?|tyres?|tires?|wheels?|jack|mechanic|service|tow|towing|recovery|assistance|help|fixed|repaired))(?![\\p{L}])" +
  "|(?:احتیاج|نیاز) (?:دارم )?(?:به |ب)?(?:یه |یک )?(?:ماشین|خودرو)|(?:ماشین|خودرو) (?:بدل|جایگزین)|(?<![\\p{L}])(?:بدل|جایگزین)(?![\\p{L}])|(?:ماشین|خودرو)(?: \\S+)? (?:می ?خوام|می ?خواهم|لازم|احتیاج)|(?:می ?خوام|می ?خواهم) (?:یه |یک )?(?:ماشین|خودرو)|اجاره (?:کنم|کردن|ماشین|خودرو)" +
  "|(?:احتاج|أحتاج|محتاج|ابغی|ابغي|أبغی|أبغي|ابی|أبی|اريد|أريد|نبی|نبغی)(?: \\p{L}+){0,2} (?:ال)?(?:سیار|مرکب|بدیل|استئجار|ایجار|إیجار)" +
  "|(?:нужн\\p{L}*|хочу|надо|требуется)(?: \\p{L}+){0,2} (?:аренд|замен|машин|автомобил)\\p{L}*|замен\\p{L}*|(?:گاڑی|گاڑي) (?:چاہیے|چاہئے|درکار)|متبادل|کرائے پر"), "iu");
const STRANDED = new RegExp(canon("(?<![\\p{L}])(?:stranded|highway|road|desert|sand|dunes?|wadi|mud|middle of|stuck|tow\\w*|recovery|roadside|help me|please help)(?![\\p{L}])|جاده|بیابان|کویر|وسط|گیر|جرثقیل|یدک|امداد|طریق|صحرا|شارع|علقت|عالق|ونش|سطحة|застрял|трасс|дорог|эвакуатор|سڑک|پھنس"), "iu");
const RENTAL_CAR = new RegExp(canon("(?<![\\p{L}])(?:the rental|your rental|my rental|rented|booked|your car|the car you|you (?:gave|rented|provided)|from you)(?![\\p{L}])|اجاره ?ای|ماشین شما|که گرفتم|رزرو|حجزت|استأجرت|سيارتكم|سیارتکم|منکم|арендован\\p{L}*|вашу? машин\\p{L}*"), "iu");
// an app or a website that "crashed" is not a car
// somebody else's old story ("my friend had an accident last year and now I'm nervous"): the "now" belongs to the customer's mood, not to the accident
const THIRD = new RegExp(canon("(?<![\\p{L}])(?:(?:my|a|his|her|our|the) (?:friend|colleague|coworker|neighbou?r|cousin|brother|sister|uncle|aunt)|someone i know)(?![\\p{L}])|دوستم|همکارم|همسایه ?ام|پسر ?عموم|برادرم|خواهرم|صديقي|صدیقی|زميلي|زمیلی|اخوي|أخي|اخي|اختي|друг\\p{L}*|коллег\\p{L}*|сосед\\p{L}*|\\bбрат\\p{L}*|сестр\\p{L}*|میرا دوست|میرے دوست|بھائی|بہن"), "iu");
const NONCAR = /\b(?:app|website|site|page|system|browser|link|server|computer|laptop|program|game)\b/i;
const CARCTX = /\b(?:car|vehicle|engine|suv|truck|road|highway|rental|bumper|driv\w+|drove)\b|ماشین|خودرو|سیار|машин|авто|گاڑی/i;

// ---- round 6: safety first ----
// A hit is "live" (a real emergency) unless something right next to the word turns it into a denial, a prevention wish, a policy or history question or a general remark, AND nothing in the
// same sentence says it is happening now. Words that say it is happening (STRONG): a first-person past verb («تصادف کردم», "I crashed"), "hit me / us / my car", "on fire", "injured / hurt" with a
// person, "ambulance needed", "just / right now", a cry for help, «شد», «پیش اومد», «صار». With such a sign the hit stays hard, whatever else the sentence says (question, insurance, "if", denial).
// A weaker sign (my / our / me / us: "Accidents happen, which car is safest for my family?") with a neutral remark gives only "soft": the staff are told, nothing else happens. No sign at all: null.
const STRONG = new RegExp(canon([
  // English
  "(?<![\\p{L}])(?:i'?m|i am|im|we'?re|we are|he'?s|she'?s|they'?re|he is|she is|they are|someone is|somebody is|people are|everyone is|my \\w+ (?:is|are|was)|i got|we got|got|was|were)(?: (?:badly|seriously|really|very|a bit|a little|quite))? (?:injured|hurt|bleeding|unconscious)",
  "(?:i|we) (?:am |are )?(?:injured|hurt|bleeding)|(?:someone|somebody|people|passengers?|driver|child|kid) (?:is |are )?(?:injured|hurt|bleeding)",
  "ambulance (?:is |was )?(?:needed|please|required|now|asap|urgent\\w*|coming)|(?:need|needs|needed|call|calling|send|get|bring) (?:an? |the |us |me )?(?:ambulance|paramedics?)",
  "(?:on fire|caught fire|catching fire)(?![\\p{L}])|(?:car|engine|hood|bonnet|vehicle) (?:is |was |just )*burning|smoke (?:is |was )?(?:coming|pouring)|(?:has |have )?(?:happened|occurred)",
  "just (?:had|got|now|crashed|hit|happened|was|were|been|saw|rear)|right now|this moment|(?:minutes?|seconds?|moments?) ago",
  "(?:hit|hits|rammed|struck|rear[- ]?ended|sideswiped|clipped|t[- ]?boned|knocked)(?: \\w+){0,2}? (?:me|us|my (?:car|vehicle|suv|rental|door|bumper)|our (?:car|vehicle|suv|rental))(?! up\\b)",
  "(?:bumped|crashed|smashed|slammed|plowed|ploughed|ran|run|backed|drove|collided)(?: \\w+)? (?:in)?to (?:me|us|my (?:car|vehicle|suv|rental)|our (?:car|vehicle|suv|rental))",
  "(?:my|our) (?:\\w+ )?(?:car|vehicle|suv|rental) (?:\\w+ )?(?:got|was|is|has been|been) (?:hit|rammed|struck|smashed|crashed|rear[- ]?ended|sideswiped|clipped|stolen|towed)",
  "(?:please help|help (?:me|us)|need(?:s)? (?:some )?help|send help|call for help|someone help|anyone help|can (?:anyone|somebody|someone) help|help!)(?! (?:me |us )?(?:to )?(?:choose|find|pick|select|decide|book|rent|understand|with (?:the|a|my) (?:booking|rental|reservation|payment|price|quote|offer)))(?![\\p{L}])",
  // Persian
  "(?:آتیش|آتش) (?:گرفت|گرفته|گرفتم|گرفتیم|گرفتن|گرفتند)|در حال سوختن",
  "(?:تصادف|حادثه|حادث|حوادث|حادثات|تصادفات)(?: \\S+)? (?:شد|شده|شدن|پیش (?:اومد|آمد)|رخ داد|اتفاق افتاد|اتفاق افتاده)|(?<![\\p{L}])پیش (?:اومد|آمد)|اتفاق افتاد",
  "(?:زخمی|مجروح) (?:شد|شدم|شدیم|شده|هستم|هستیم|است|داریم|دارم|دارد)|(?:من|ما|همسرم|زنم|شوهرم|بچم|بچه ?ام|پسرم|دخترم|مادرم|پدرم|دوستم|راننده|یکی|کسی)(?: \\S+)? (?:زخمی|مجروح)",
  "(?:بهم|بهمون|بهش|به من|به ما|به ماشینم|به ماشین ما|به ماشینمون|به خودروم)(?: \\S+){0,3}? (?:زد|زدن|زدند|کوبید|خورد|زده)|(?:زد|زدن|زدند|کوبید|کوبیدن|خورد|خوردن) (?:به|توی|تو) (?:من|ما|ماشینم|ماشینمون|خودروم|ماشین ما|ماشین من)|از (?:پشت|بغل|جلو)(?: \\S+){0,2}? (?:زد|زدن|کوبید|زدند)",
  "(?<![\\p{L}])کمک(?:[،!]| کنید| کنین| کن(?![\\p{L}])| لازم| می ?خوام| می ?خواهم)|کمکم کنید|کمکمون کنید|اورژانس|آمبولانس|همین الان|(?<![\\p{L}])الان|فورا|فوری",
  // Arabic
  "(?<!(?:^| )(?:ما|لا|لم|ليس|مو|مب|مش|لو|اذا|إذا) )(?:(?:ال)?(?:حادث\\S*|حوادث|حریق|حرائق)(?: \\S+){0,2} (?:صار|حصل|وقع|حدث|صارت|حصلت|وقعت)\\S*|(?:صار|حصل|وقع|حدث|صارت|حصلت|وقعت)\\S*(?: \\S+){0,2} (?:ال)?(?:حادث\\S*|حوادث|حریق|حرائق))",
  "اشتعل|احترق|تحترق|ولعت|(?:ضرب|دعس|صدم|دعم)(?:ني|نا|تني|تنا|وني|ونا)|ساعدني|ساعدوني|ساعدونا|النجدة|الحقوني|إسعاف|اسعاف|(?<![\\p{L}])(?:الان|الآن|توا)(?![\\p{L}])|قبل قلیل",
  // Russian
  "помогите|я попал\\p{L}*|мы попали|(?:меня|нас) (?:сбил\\p{L}*|ударил\\p{L}*|задел\\p{L}*|протаранил\\p{L}*|подрезал\\p{L}*)|(?:в|на) (?:мою|нашу) машин\\p{L}*|(?:моя|наша) машина (?:горит|загорелась|сгорела)|загорел\\p{L}*|горит|только что|сейчас|ранен\\p{L}*|скор(?:ую|ая)",
  // Urdu
  "مدد|جل (?:رہی|رہا|گئی|گیا)|آگ لگ|ہو (?:گیا|گئی)(?![\\p{L}])|(?<![\\p{L}])ابھی|زخمی (?:ہے|ہیں|ہوا|ہو گیا|ہو گئی)|ٹکر (?:مار|ماری|دی|لگ)",
].join("|")), "iu");
// my / our / me / us: a sign that it may be the customer's own, too weak to count as "it happened" next to a neutral remark
const WEAK = new RegExp(canon("(?<![\\p{L}])(?:my|our|me|us|mine|myself)(?![\\p{L}])|ماشینم|خودروم|ماشینمون|ماشین ما|(?<![\\p{L}])(?:من|ما|برام|برامون|بهم|بهمون)(?![\\p{L}])|سیارتی|سیارتنا|عندی|عندنا|لدی|(?<![\\p{L}])(?:لی|لنا|معی)(?![\\p{L}])|(?<![\\p{L}])(?:мо[яйеию]|мою|мой|наш\\p{L}*|меня|мне|мы|нам|нас)(?![\\p{L}])|میری|میرا|میرے|ہماری|ہمارا|ہمارے|مجھے|ہمیں"), "iu");
// Neutral remarks, only when they stand right next to the word (nothing or one word between, in the same comma part): a policy or insurance question, a wish not to have one, a general remark.
const L0 = "(?<![\\p{L}\\p{M}])";
const NEAR_BEFORE_MARKS = L0 + "(?:in case of|incase|what happens|what'?s|how (?:much|does)|does|do you|do i need|is there|are there|cover(?:s|ed|age)?|insurance|insured|policy|excess|deductible|terms|procedure|clearance|required|included|allowed|fines?|fined|worried about|afraid of|scared of|fear of|worry about|reduce|avoid|prevent)(?![\\p{L}])" +
  "|(?:بیمه|پوشش|قانون|شرایط|جریمه|جرایم|تامین|تأمین|نمی ?خوام|نمی ?خواهم|نخوام|نباید|ممکنه|ممکن است|مبادا|نکنه|ترس از|می ?ترسم از|تغطیة|شروط|غرامة|لا (?:اريد|ابغی|ابی|أريد|أبغی|أبی)|ما (?:ابغی|ابی|أبغی|أبی|اريد|أريد)|в случае|страховк\\p{L}*|штраф\\p{L}*|правила|условия|франшиз\\p{L}*|не хочу|не хотим|боюсь|любят|любит|بیمہ|انشورنس|پالیسی|جرمانہ|شرائط|نہیں چاہتا|نہیں چاہتی|نہیں چاہتے|ڈر)(?![\\p{L}])";
const NEAR_AFTER_MARKS = "(?:" + NEG_AFTER_STRONG + "|(?:can |could |may |will |do |does )?(?:happen|occur)s?\\b|(?:are|is) (?:common|everywhere|scary|dangerous|a risk)\\b|(?:کی|کے) صورت|(?:سے )?ڈر|کثیر\\S*|نمی ?خوام|نمی ?خواهم|نخوام|زیاد|زیاده|فراوان|شایع|رایج|معمولی|ممکنه|پیش می ?(?:اد|آید)|بیمه|پوشش|تغطیة|التأمین|تحدث|تصیر|تقع|شائع|عادی|бывают|случаются|часто|страховк|ہوتے ہیں|ہوتا ہے|عام|نہیں چاہ)";
const BEFORE_NEAR = new RegExp(canon(`(?:${NEAR_BEFORE_MARKS})(?: [^\\s,;:،؛]+)? ?$`), "iu");
const AFTER_NEAR = new RegExp(canon(`^ ?(?:[^\\s,;:،؛]+ )?${NEAR_AFTER_MARKS}`), "iu");
// a game, a film, a cartoon: "my kids love accidents in games" is not a report
const GAME_CTX = new RegExp(canon("(?<![\\p{L}])(?:games?|gaming|video ?games?|movies?|films?|cartoons?|toys?|simulator|series|episode)(?![\\p{L}])|بازی|فیلم|کارتون|سریال|لعبة|لعبه|ألعاب|العاب|فلم|مسلسل|игр\\p{L}*|фильм\\p{L}*|мульт\\p{L}*|сериал\\p{L}*|кино|کھیل|گیم|کارٹون"), "iu");
const COND_BEFORE = new RegExp(canon("(?<![\\p{L}\\p{M}])(?:if|in case|incase|what if|suppose|اگر|اگه|چنانچه|در صورت|في حال|في حالة|فی حالة|بحال|اذا|إذا|لو|عند|в случае|если|что если|при)(?![\\p{L}\\p{M}])"), "iu");
const PART_END = /[,;:،؛]| [-–—] /;

/** How alive a hit is: 2 = a real report, 1 = ambiguous (at most "soft"), 0 = a neutral remark (a denial, a question about the policy or the car's history, a general remark). */
type Sig = { strong: boolean; firstP: boolean; weak: boolean; game: boolean; question: boolean };
const PART = ",;:،؛";
function stateIn(re: RegExp, s: string, sig: Sig): 0 | 1 | 2 {
  let best: 0 | 1 | 2 = 0;
  for (const m of s.matchAll(re)) {
    const at = m.index ?? 0;
    let end = at + m[0].length;
    while (end < s.length && /[\p{L}\p{M}]/u.test(s[end])) end++; // the rest of the word
    // the comma part the word stands in: a remark in another part ("accident happened, what about insurance") does not neutralise it
    let from = at; while (from > 0 && !PART.includes(s[from - 1])) from--;
    let to = end; while (to < s.length && !PART.includes(s[to])) to++;
    const after = s.slice(end, Math.min(to, end + 60)), cond = COND_BEFORE.test(s.slice(from, at));
    // a denial ("no accident", "accident-free", «نداشتم»): only a sign that it is happening cancels it. "free / history / insurance" right after the word is not cancelled by a first-person verb either ("I had an accident-free record")
    const denyStrong = NEG_AFTER_S.test(after);
    const deny = denyStrong || NEG_BEFORE.test(s.slice(Math.max(from, at - 50), at)) || NEG_AFTER_W.test(after);
    // a question or a remark ("does insurance cover an accident?", "Accidents happen", "if I crashed"): ambiguous when the customer speaks of themselves
    const remark = BEFORE_NEAR.test(s.slice(Math.max(from, at - 60), at).replace(/ +$/, "")) || AFTER_NEAR.test(after) || cond || sig.game || (sig.question && (HIST.test(s.slice(from, to)) || (!sig.weak && POLICY_ANY.test(s.slice(from, to)))));
    if (!deny && !remark) return 2;
    if (sig.strong || (sig.firstP && !cond && !denyStrong)) return 2; // it is happening: nothing around it cancels it
    if (!deny && (sig.firstP || sig.weak)) best = 1; // "if I crashed", "Accidents happen, which car is safest for my family?": maybe, tell the staff
  }
  return best;
}
const hitState = (k: Kind, s: string, lat: string, sig: Sig): 0 | 1 | 2 =>
  Math.max(stateIn(k.x, s, sig), stateIn(k.en, s, sig), lat !== s ? stateIn(k.en, lat, sig) : 0) as 0 | 1 | 2;

/** "hard": a real emergency (accident, hit by another car, theft, fire, smoke, injury, ambulance, brakes failed). "assist": breakdown, flat tyre, battery, fuel, locked keys, stranded, tow
 *  (the team is told, no 999 text). "soft": might be one (police, or an old story). null: no. Safety first (round 6): a word is cancelled only by a denial, prevention wish, policy/history question or general remark standing right next to it, and only when nothing in the sentence says it is happening (STRONG: first-person verb, "hit me/us", "on fire", "injured" with a person, "ambulance needed", "just now", a cry for help); an unclear case is soft, never null. Judged sentence by sentence: a policy-style sentence ("does insurance cover an accident?")
 *  or a question about the car's history ("has this car ever been in an accident?") is skipped unless the message says it is happening, and an old story ("the accident last week")
 *  is only soft unless the sentence says "now". */
export type Emergency = "hard" | "assist" | "soft" | null;
export function emergencyLevel(text: string): Emergency {
  const t = normalize(text);
  if (!t) return null;
  // windows of 1000 characters (a little overlap, at most 8): no stretch of a long text goes unread, the work stays bounded
  let best = 0;
  for (let at = 0, n = 0; at < t.length && n < MAX_WINDOWS && best < 3; at += WINDOW - 100, n++) best = Math.max(best, scan(t.slice(at, at + WINDOW)));
  return best === 3 ? "hard" : best === 2 ? "assist" : best === 1 ? "soft" : null;
}
const WINDOW = 1000, MAX_WINDOWS = 8;
function scan(t: string): number {
  const RANK = { hard: 3, assist: 2, soft: 1 } as const;
  const cry = CRY.test(t);
  const sentences = [...t.matchAll(/[^.!?؟\n]+[.!?؟]*/g)].map((m) => m[0]);
  const temps = sentences.map((x) => TEMP.test(x)), nTemp = temps.filter(Boolean).length;
  let best = 0;
  sentences.forEach((raw, si) => {
    const tempElsewhere = nTemp - (temps[si] ? 1 : 0) > 0;
    for (const clause of raw.replace(/[.!?؟]+$/, "").split(CONTRAST)) {
      const s = clause.trim();
      if (!s) continue;
      const lat = toLatin(fixMixed(s));
      const strong = cry || tempElsewhere || TEMP.test(s);
      const sig: Sig = { strong: strong || STRONG.test(s) || (lat !== s && STRONG.test(lat)), firstP: FIRSTP.test(s) || (lat !== s && FIRSTP.test(lat)), weak: WEAK.test(s) || (lat !== s && WEAK.test(lat)),
        game: GAME_CTX.test(s), question: /[?؟]/.test(raw) || QSTART.test(s) || ASKING.test(s) };
      const hard = Math.max(hitState(HARD, s, lat, sig), hitState(HARD7, s, lat, sig), hitState(HARD8, s, lat, sig)) as 0 | 1 | 2, assist = Math.max(hitState(ASSIST, s, lat, sig), hitState(ASSIST8, s, lat, sig)) as 0 | 1 | 2, soft = Math.max(hitState(SOFT, s, lat, sig), hitState(SOFT8, s, lat, sig)) as 0 | 1 | 2, th = hitState(THEFT, s, lat, sig);
      const theft = th ? (NOT_CAR_OBJ.test(s) ? (CAR_WORD.test(s) ? "soft" : null) : CAR_WORD.test(s) ? (th === 2 && !(sig.question && !sig.strong && !sig.firstP && HYPO_THEFT.test(s)) ? "hard" : "soft") : "soft") : null;
      let l: "hard" | "assist" | "soft" | null = hard === 2 || theft === "hard" ? "hard" : assist === 2 ? "assist" : theft ?? (hard || assist || soft ? "soft" : null);
      if (!l) continue;
      if (l === "assist" && NEED_CAR.test(s) && !STRANDED.test(s) && !RENTAL_CAR.test(s)) l = "soft";
      // round 8: a question about who pays for a tow is not a breakdown (when the tow word is the only thing that made it one)
      if (l === "assist" && sig.question && !sig.strong && !sig.firstP && COST_Q.test(s)) { const s2 = s.replace(TOW_RE, " "); const lat2 = toLatin(fixMixed(s2)); if (!hitState(ASSIST, s2, lat2, sig) && !hitState(ASSIST8, s2, lat2, sig)) continue; }
      if (NONCAR.test(s) && !CARCTX.test(s)) continue;
      // an old story is only soft, unless this very sentence says "now" (a bare "now need a car" is not "it is happening now")
      const nowSaid = NOW.test(s) && !(PAST.test(s) && NEED_CAR.test(s) && !/right now|just now|الان|الآن|сейчас|ابھی|همین/.test(s));
      if (PAST.test(s) && (!nowSaid || THIRD.test(s)) && !strong) l = "soft";
      best = Math.max(best, RANK[l]);
    }
  });
  return best;
}
// ---- round 7: the safety net ----
// The word lists above are short on purpose (a long list is a long list of false alarms) but every round the judges found new phrasings. So the lists no longer have to be complete:
// any message that carries a DANGER word (broad vocabulary, typos, five languages) and that the lists left at "null" is lifted to at least "soft" (staff are told, the bot goes on, no
// 999 text). It stays null only when the sentence is plainly a sales or policy question (a question or a condition, about history or insurance, and nothing in it says "my / me / now / I did")
// or the word is denied right next to it ("accident free"). Whether it is a real emergency is then asked of the model (see api/_wa-second.ts), which can only raise the level.
const DANGER = mk(
  "a[cxs]{1,3}[ie]?d[ae]?n?t\\w*|crash\\w*|crsh\\w*|collid\\w*|collision\\w*|fire|fires|flames?|flaming|blaz\\w+|burn\\w*|smok\\w*|smoulder\\w*|explo\\w*|blast|brak\\w*|brkes?|airbags?|air bags?|" +
  "total+ed|roll(?:ed|ing)?|rollover|flip\\w*|overturn\\w*|swerv\\w*|skid\\w*|spun|wreck\\w*|smash\\w*|slam\\w*|bump\\w*|bang\\w*|hit(?! the (?:road|gym|beach|mall|streets?|town|button|link))|hits|hitting|rammed|struck|run over|ran over|crush\\w*|" +
  "wheel (?:came|fell|flew) off|steering (?:locked|failed|stuck)|injur\\w*|hurt|bleed\\w*|blood|unconscious|faint\\w*|passed out|knocked out|ambulance|paramedic\\w*|dead|died|dying|killed|death|coma|choking|seizure|heart attack|" +
  "stolen|stole|steal\\w*|theft|thie(?:f|ves)|nicked|robb\\w*|burgl\\w*|carjack\\w*|break[- ]?in|broke into|electrocut\\w*|short circuit|sparks?|sparking|fuel leak|leak\\w*|flood\\w*|drown\\w*|sank",
  "تصاد[فقت]\\S*|تسادف\\S*|تصادم\\S*|حادث\\S*|ضربه|(?<!زنگ )(?<!پیام )(?<!حرف )(?<!سر )(?<!صدا )(?<!ایمیل )(?<!تماس )(?<!دست )(?<!قدم )(?<!تلفن )(?:زد|زدن|زدند|زدم|زدیم)|کوبید\\S*|چپ (?:کرد|شد)|واژگون\\S*|" +
  "آتش|آتیش|اتش|سوخت\\S*|سوز\\S*|می ?سوز\\S*|دود|شعله|ترمز|ترمس|بیهوش|بی ?هوش|غش|زخمی|مجروح|خونریزی|خون(?![\\p{L}])|آسیب|صدمه|له شد|منفجر\\S*|انفجار|برق ?گرفت\\S*|" +
  "دزد\\S*|سرق\\S*|ربود\\S*|اورژانس|آمبولانس|فوت|کشته|خفه",
  "حادث\\S*|حوادث|تصادم|اصطدم\\S*|اصطدا?م|صدم\\S*|ضرب\\S*|دعس\\S*|دعم\\S*|ارتطم\\S*|حرق|حریق|حرائق|احترق|تحترق|دخان|تدخن|یدخن|اشتعل\\S*|ولع\\S*|انقلب\\S*|تحطم\\S*|تهشم\\S*|تکسر\\S*|انکسر\\S*|کسر\\S*|فرامل|مکابح|فرمل\\S*|" +
  "مصاب|إصابة|اصابة|اغمی\\S*|مغمی|فقد(?:ت|ان)? (?:ال)?وعی|نزیف|اسعاف|إسعاف|سرق\\S*|مسروق|انسرق\\S*|حرامی|لص|صعق|کهرب\\S*|انفجر\\S*|انفجار|غرق\\S*|نار|خدش\\S*|یختنق",
  "авари\\p{L}*|дтп|столкн\\p{L}*|столкновени\\p{L}*|удар\\p{L}*|врез\\p{L}*|въех\\p{L}*|сбил\\p{L}*|сбит\\p{L}*|задел\\p{L}*|перевер\\p{L}*|опрокин\\p{L}*|кувырк\\p{L}*|загор\\p{L}*|гори\\p{L}*|горел\\p{L}*|пожар\\p{L}*|дым\\p{L}*|задым\\p{L}*|" +
  "подушк\\p{L}*|тормоз\\p{L}*|управлени\\p{L}*|без сознания|сознани\\p{L}*|обморок\\p{L}*|ранен\\p{L}*|травм\\p{L}*|кров\\p{L}*|скора\\p{L}*|скорую|угна\\p{L}*|украл\\p{L}*|краж\\p{L}*|взрыв\\p{L}*|взорв\\p{L}*|разбил\\p{L}*|разбит\\p{L}*|занос\\p{L}*|занесло|вылетел\\p{L}*|искр\\p{L}*|утон\\p{L}*",
  "الٹ\\p{L}*|پلٹ\\p{L}*|حادث\\p{L}*|ایکسیڈنٹ|ایکسیڈینٹ|ٹکر\\p{L}*|بے ?ہوش|بیہوش|کنٹرول|مار دی|دھواں|دھوئیں|آگ|جل (?:رہی|رہا|رہے|گئی|گیا)|جلنے|جلا|جلی|جلتی|جلتا|دھماکہ|زخمی|خون|بریک(?: نہیں| فیل| خراب)*|چوری|چور|ڈکیتی|ایمبولینس|ٹوٹ\\p{L}*|پھٹ\\p{L}*|ڈوب\\p{L}*",
);
const CONN = "(?:and|or|but|while|because|so|then|و|и|или|اور|یا|که|پس)";
const COND_NEAR = new RegExp(canon(`(?<![\\p{L}\\p{M}])(?:if|in case|incase|what if|suppose|اگر|اگه|چنانچه|در صورت|في حال|في حالة|فی حالة|بحال|اذا|إذا|لو|в случае|если|что если)(?![\\p{L}\\p{M}])(?: (?!${CONN}(?![\\p{L}\\p{M}]))[^\\s,;:،؛]+){0,1} ?$`), "iu");
const POLICY_ANY = new RegExp(canon(L0 + "(?:insurance|insured|cover(?:s|ed|age)?|policy|excess|deductible|terms|rules|fines?|fined|what (?:to do|happens|should)|in case of|procedure|بیمه|پوشش|شرایط|قوانین|قانون|جریمه|چیکار|چه کار|چی کار|چی میشه|تغطی[ةه]|تأمین|التأمین|التامین|شروط|غرام[ةه]|ماذا|страхов|штраф|что делать|правила|условия|покрыва|بیمہ|انشورنس|پالیسی|جرمانہ|شرائط|کیا کروں|کیا کریں|کور)"), "iu");
/** One danger word that is not denied right next to it ("accident free", "no accident") unless the sentence says it is happening. */
function liveHit(re: RegExp, s: string, sig: Sig): 0 | 1 | 2 {
  let n = 0, out: 0 | 1 | 2 = 0;
  for (const m of s.matchAll(re)) {
    if (++n > 60) return 1; // a wall of danger words is not a sales question
    const at = m.index ?? 0;
    let end = at + m[0].length;
    while (end < s.length && /[\p{L}\p{M}]/u.test(s[end])) end++;
    let from = at; while (from > 0 && !PART.includes(s[from - 1])) from--;
    let to = end; while (to < s.length && !PART.includes(s[to])) to++;
    const after = s.slice(end, Math.min(to, end + 60)), cond = COND_BEFORE.test(s.slice(from, at));
    const denyStrong = NEG_AFTER_S.test(after);
    const deny = denyStrong || NEG_BEFORE.test(s.slice(Math.max(from, at - 50), at)) || NEG_AFTER_W.test(after);
    if (!deny || sig.strong || (sig.firstP && !cond && !denyStrong)) { if (!COND_NEAR.test(s.slice(from, at))) return 1; out = 2; }
  }
  return out;
}
/** True when the text carries a danger word (the broad vocabulary of the safety net), whatever the lists decided. */
export function hasDanger(text: string): boolean {
  const t = normalize(text);
  if (!t) return false;
  const lat = toLatin(fixMixed(t));
  return t.search(DANGER.x) >= 0 || t.search(DANGER.en) >= 0 || lat.search(DANGER.en) >= 0 || BARE.test(t) || R8ALL.some((k) => t.search(k.x) >= 0 || t.search(k.en) >= 0 || lat.search(k.en) >= 0);
}
/** emergencyLevel plus the safety net: a danger word left at null is "soft" unless the sentence is plainly a sales or policy question or the word is denied. */
export function safetyLevel(text: string): Emergency {
  const base = emergencyLevel(text);
  if (base) return base;
  const t = normalize(text);
  if (!t) return null;
  if (BARE.test(t)) return "soft"; // «help», «کمک», «помогите»: a cry for help alone
  if (!hasDanger(text)) return null;
  const cry = CRY.test(t);
  const sentences = [...t.matchAll(/[^.!?؟\n]+[.!?؟]*/g)].map((m) => m[0]).slice(0, 400);
  const temps = sentences.map((x) => TEMP.test(x)), nTemp = temps.filter(Boolean).length;
  for (let si = 0; si < sentences.length; si++) {
    const raw = sentences[si], tempElsewhere = nTemp - (temps[si] ? 1 : 0) > 0;
    for (const clause of raw.replace(/[.!?؟]+$/, "").split(CONTRAST)) {
      const s = clause.trim();
      if (!s) continue;
      const lat = toLatin(fixMixed(s));
      const strong = cry || tempElsewhere || TEMP.test(s);
      const sig: Sig = { strong: strong || STRONG.test(s) || (lat !== s && STRONG.test(lat)), firstP: FIRSTP.test(s) || (lat !== s && FIRSTP.test(lat)), weak: WEAK.test(s) || (lat !== s && WEAK.test(lat)),
        game: GAME_CTX.test(s), question: /[?؟]/.test(raw) || QSTART.test(s) || ASKING.test(s) };
      const hits = [liveHit(DANGER.x, s, sig), liveHit(DANGER.en, s, sig), lat !== s ? liveHit(DANGER.en, lat, sig) : 0, ...R8ALL.flatMap((k) => [liveHit(k.x, s, sig), liveHit(k.en, s, sig), lat !== s ? liveHit(k.en, lat, sig) : 0])]; // round 8: the new lists are part of the net too
      if (!hits.some((h) => h)) continue;
      if (NONCAR.test(s) && !CARCTX.test(s)) continue;
      // plainly a sales or policy remark: a real question mark with history in it or an insurance question that STARTS as a question ("does insurance cover...?"), OR every live word sits right behind an "if", OR a game; and nothing says "me / my / now / I did"
      const plain = (!sig.strong && !sig.firstP && PRODUCT.test(s) && sig.question) || (!sig.strong && !sig.firstP && !sig.weak && ((/[?؟]/.test(raw) && (HIST.test(s) || (POLICY_ANY.test(s) && QSTART.test(s)))) || hits.every((h) => h !== 1) || sig.game));
      if (!plain) return "soft";
    }
  }
  return null;
}
/** A customer message that reads like a real emergency (see emergencyLevel "hard"). */
export const isEmergency = (text: string) => emergencyLevel(text) === "hard";

// ---- handoff: reasons that always pause the bot (whole words for English: "personal" is not "person") ----
const MUST_EN = "chang(?:e|es|ed|ing)|cancel(?:l?ed|l?ing|lation|s)?|modif(?:y|ied|ication|ications)|extend(?:ed|ing|s)?|extension|refund(?:s|ed)?|complain(?:t|ts|ed|ing)?|damag(?:e|es|ed)|disput(?:e|es|ed)|person|human|agent|manager|representative";
const MUST_OTHER = "تغییر|لغو|کنسل|تمدید|شکایت|خسارت|بازپرداخت|استرداد|اختلاف|اپراتور|انسان|کارمند|مدیر|تغيير|إلغاء|الغاء|تمديد|شكوى|شكاوي|ضرر|أضرار|استرجاع|نزاع|موظف|مدير|شخص";
const MUST_PAUSE = new RegExp(canon(`(?<![\\p{L}\\p{M}])(?:${MUST_EN})(?![\\p{L}\\p{M}])|(?<![\\p{L}\\p{M}])(?:${MUST_OTHER})`), "iu");
export const mustPause = (reason: string) => MUST_PAUSE.test(normalize(reason)) || ["hard", "assist"].includes(String(emergencyLevel(reason)));

// ---- the reply must be in the customer's language ----
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
/** False when a reply is clearly in another language than `want` (Persian with Arabic letters, Arabic with Persian letters, English to an Arabic-script customer, and the reverse). */
export function replyLangOk(reply: string, want: Script): boolean {
  if (want === "urdu" || want === "cyrillic") return true;
  const s = String(reply ?? "").replace(/https?:\/\/\S+/g, " ").replace(/\S*[\d٠-٩۰-۹]\S*/g, " ");
  const latin = count(s, /[A-Za-z]/g), arab = count(s, /[؀-ۿ]/g), total = latin + arab;
  if (total < 14) return true;
  if (want === "latin") return arab / total < 0.3;
  if (arab / total < 0.15) return false; // Arabic-script customer got (almost) only Latin letters: English; a Latin car name inside a Persian or Arabic sentence is fine
  if (want === "persian") { const n = count(s, /[كيىة]/g); return !(n >= 3 && n / arab > 0.04); }
  const n = count(s, /[پچژگکی]/g); // arabic
  return !(n >= 3 && n / arab > 0.04);
}
