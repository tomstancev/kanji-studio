// Reviewed wording for the grammar sections: what a dictionary entry cannot tell.

/** Words whose first dictionary label is not the way they are mostly used. */
export const DEFAULT_CATEGORY = {
  最近: "adv", 突然: "adv", 全部: "adv", 直接: "adv", 沢山: "adv", 大変: "na", 安全: "na", 自由: "na", 危険: "na", 幸せ: "na", 暇: "na", 一番: "adv", 偶然: "adv",
};

/** Readings to offer first where the dictionary order differs from everyday use. */
export const DEFAULT_READING = { 弾く: "ひく", 開く: "あく" };

/** Everyday sense of verbs whose first dictionary gloss is a rarer one. */
export const VERB_ENGLISH = {
  "浴びる:あびる": "bathe in", "磨く:みがく": "brush", "吸う:すう": "inhale", "休む:やすむ": "rest", "降りる:おりる": "get off", "渡す:わたす": "hand over",
  "弾く:ひく": "play an instrument", "着く:つく": "arrive", "曲がる:まがる": "turn", "渡る:わたる": "cross", "呼ぶ:よぶ": "call", "話す:はなす": "speak",
  "習う:ならう": "learn", "撮る:とる": "take a photo", "閉まる:しまる": "close", "帰る:かえる": "return home",
};

export const PRONOUN_ENGLISH = { she: "her", he: "him", i: "me", they: "them", we: "us", you: "you" };

/** English after "Is …" for adjectives that ADJECTIVE_ENGLISH leaves out of phrases. */
export const PREDICATE_ENGLISH = {
  多い: "numerous", 少ない: "few in number", 欲しい: "wanted", 好き: "liked", 大好き: "loved", 嫌い: "disliked", 上手: "skillful", 下手: "unskilled",
  苦手: "bad at it", 得意: "good at it", 同じ: "the same", 色々: "various", 様々: "various", 駄目: "no good", 平気: "unbothered", 夢中: "absorbed in it",
  結構: "fine", 最低: "the worst", 最悪: "the worst", 羨ましい: "enviable", 恋しい: "missed", 惜しい: "regrettable", 勿体ない: "wasteful", 当然: "natural",
};

/** Nouns that take no "a / an" in English. */
export const UNCOUNTABLE = new Set(
  ("water rain snow work music tea coffee money rice news advice information weather love health food meat fish bread milk sugar salt sake beer wine air wind fire " +
    "homework housework luggage furniture traffic knowledge research education history nature art time spring summer autumn fall winter morning noon breakfast lunch dinner " +
    "today tomorrow yesterday tonight electricity gold silver iron paper grass blood hair happiness peace freedom safety strength courage help luck fun japanese english chinese japan " +
    "clothing clothes baggage sunshine sunlight thunder fog ice sand soil wood oil gasoline mathematics science economics politics sleep marriage culture baseball soccer tennis cooking " +
    "shopping travel study practice training experience truth reality beauty youth old age north south east west left right cotton soap medicine fruit silence darkness light heat").split(" "),
);

const PAST = Object.fromEntries(
  ("eat:ate drink:drank see:saw read:read write:wrote speak:spoke buy:bought do:did have:had get:got sleep:slept meet:met understand:understood say:said know:knew make:made " +
    "leave:left take:took go:went come:came put:put sell:sold teach:taught lend:lent swim:swam run:ran stand:stood sit:sat ride:rode begin:began win:won think:thought feel:felt " +
    "wear:wore cut:cut give:gave send:sent forget:forgot build:built break:broke bring:brought lose:lost fall:fell throw:threw sing:sang draw:drew find:found choose:chose hold:held " +
    "become:became grow:grew blow:blew fly:flew hear:heard keep:kept let:let pay:paid rise:rose set:set shut:shut spend:spent tell:told wake:woke bend:bent bite:bit burn:burned " +
    "catch:caught dig:dug drive:drove fight:fought freeze:froze hang:hung hide:hid hit:hit hurt:hurt lay:laid lead:led lie:lay light:lit mean:meant quit:quit ring:rang seek:sought " +
    "shake:shook shine:shone show:showed sew:sewed shoot:shot spread:spread steal:stole stick:stuck strike:struck sweep:swept tear:tore undergo:underwent wind:wound bet:bet bear:bore " +
    "split:split sink:sank swell:swelled overcome:overcame withdraw:withdrew forgive:forgave bind:bound weave:wove spin:spun lean:leaned learn:learned dream:dreamed").split(" ").map((p) => p.split(":")),
);
const DOUBLED = new Set("stop plan drop grab beg hug rob rub slip step trip wrap chat fit jog nod pat rip shop skip snap stir tap trim flip clap drag wag admit occur prefer refer permit commit regret transfer".split(" "));

/** "eat a meal" → "ate a meal", "be late" → "was late". */
export function pastTense(e) {
  const [verb, ...rest] = e.split(" ");
  const past =
    verb === "be" ? "was"
    : PAST[verb] ? PAST[verb]
    : DOUBLED.has(verb) ? `${verb}${verb.at(-1)}ed`
    : /e$/.test(verb) ? `${verb}d`
    : /[^aeiou]y$/.test(verb) ? `${verb.slice(0, -1)}ied`
    : `${verb}ed`;
  return [past, ...rest].join(" ");
}

/**
 * Everyday adverbs.
 *   en       one English adverb (or short phrase)
 *   negative true when the word needs a negative ending
 *   note     how it is used
 *   usage    [phrase, English]
 */
export const ADVERBS = {
  全然: { en: "at all", negative: true, note: "Normally used with a negative ending: 全然〜ない – “not … at all”. In casual speech it can also stress something positive.", usage: [["全然分からない（わからない）", "To not understand at all"], ["全然違う（ちがう）", "To be completely different"], ["全然食べない（たべない）", "To not eat at all"], ["全然ない", "There is none at all"]] },
  必ず: { en: "without fail", note: "Used for things that always happen or that someone will definitely do. For “not necessarily”, Japanese uses 必ずしも〜ない.", usage: [["必ず行く（いく）", "To go without fail"], ["必ず勝つ（かつ）", "To be sure to win"], ["必ず連絡する（れんらくする）", "To be sure to get in touch"], ["必ずしも", "(Not) necessarily"]] },
  多分: { en: "probably", note: "Often paired with a guess at the end of the sentence: 多分〜でしょう / だろう / と思う.", usage: [["多分来る（くる）", "Will probably come"], ["多分そうだ", "It is probably so"], ["多分大丈夫（だいじょうぶ）だ", "It is probably all right"]] },
  絶対: { en: "absolutely", note: "Used with or without に. With a negative ending it means “never” or “absolutely not”.", usage: [["絶対に行く（いく）", "To definitely go"], ["絶対に駄目（だめ）だ", "It is absolutely not allowed"], ["絶対に忘れない（わすれない）", "To never forget"]] },
  絶対に: { en: "absolutely", note: "With a negative ending it means “never” or “absolutely not”.", usage: [["絶対に行く（いく）", "To definitely go"], ["絶対に駄目（だめ）だ", "It is absolutely not allowed"], ["絶対に忘れない（わすれない）", "To never forget"]] },
  特に: { en: "especially", note: "Picks out one thing from a group. With a negative ending it means “not particularly”.", usage: [["特に好き（すき）だ", "To especially like"], ["特に大切（たいせつ）だ", "To be especially important"], ["特にない", "Nothing in particular"]] },
  突然: { en: "suddenly", note: "Describes something unexpected. As an adjective it takes の or な: 突然の – “sudden”.", usage: [["突然止まる（とまる）", "To stop suddenly"], ["突然泣き出す（なきだす）", "To suddenly start crying"], ["突然の雨（あめ）", "Sudden rain"]] },
  急に: { en: "suddenly", note: "The に-form of 急（きゅう） (“sudden”). Describes a quick, unexpected change.", usage: [["急に止まる（とまる）", "To stop suddenly"], ["急に寒く（さむく）なる", "To suddenly get cold"], ["急に走り出す（はしりだす）", "To suddenly start running"]] },
  一緒に: { en: "together", note: "The person you do it with takes と: 友達（ともだち）と一緒に – “together with a friend”.", usage: [["一緒に行く（いく）", "To go together"], ["一緒に食べる（たべる）", "To eat together"], ["友達（ともだち）と一緒に", "Together with a friend"]] },
  本当に: { en: "really", note: "The に-form of 本当（ほんとう） (“truth”). It stresses adjectives and verbs alike.", usage: [["本当に好き（すき）だ", "To really like"], ["本当に美味しい（おいしい）", "Really delicious"], ["本当にありがとう", "Thank you very much"]] },
  最近: { en: "recently", note: "Covers the time from a while ago up to now. Before a noun it takes の: 最近の – “recent”.", usage: [["最近忙しい（いそがしい）", "To be busy lately"], ["最近の若者（わかもの）", "Young people these days"], ["最近まで", "Until recently"]] },
  時々: { en: "sometimes", note: "A frequency word: いつも (always) – よく (often) – 時々 (sometimes) – 全然〜ない (never).", usage: [["時々会う（あう）", "To meet sometimes"], ["時々料理（りょうり）をする", "To cook sometimes"], ["時々雨（あめ）が降る（ふる）", "It rains sometimes"]] },
  毎日: { en: "every day", note: "Time words such as 毎日 take no に. Before a noun it takes の: 毎日の – “daily”.", usage: [["毎日勉強する（べんきょうする）", "To study every day"], ["毎日歩く（あるく）", "To walk every day"], ["毎日の生活（せいかつ）", "Daily life"]] },
  既に: { en: "already", note: "A more formal word than もう. Usually followed by the past or 〜ている.", usage: [["既に終わった（おわった）", "Already finished"], ["既に知っている（しっている）", "To already know"], ["既に始まっている（はじまっている）", "To have already started"]] },
  直ぐ: { en: "right away", note: "Often written in kana (すぐ), and also used with に: 直ぐに.", usage: [["直ぐ行く（いく）", "To go right away"], ["直ぐ近く（ちかく）", "Very close by"], ["もう直ぐ", "Soon"]] },
  少し: { en: "a little", note: "More polite than ちょっと. 少しも〜ない means “not even a little”.", usage: [["少し待つ（まつ）", "To wait a little"], ["少し高い（たかい）", "A little expensive"], ["もう少し", "A little more"]] },
  全部: { en: "all of it", note: "Before a noun it takes の: 全部の – “all the …”. 全部で gives a total.", usage: [["全部食べる（たべる）", "To eat all of it"], ["全部の部屋（へや）", "All the rooms"], ["全部で", "In total"]] },
  沢山: { en: "a lot", note: "Usually written in kana (たくさん). Before a noun it takes の: 沢山の人（ひと）– “many people”.", usage: [["沢山食べる（たべる）", "To eat a lot"], ["沢山の人（ひと）", "Many people"], ["沢山ある", "There are a lot"]] },
  直接: { en: "directly", note: "Before a noun it takes の: 直接の – “direct”.", usage: [["直接話す（はなす）", "To speak directly"], ["直接会う（あう）", "To meet in person"], ["直接の原因（げんいん）", "The direct cause"]] },
  初めて: { en: "for the first time", note: "Before a noun it takes の: 初めての – “first”. Do not confuse it with 始めて, the て-form of 始める (“to begin”).", usage: [["初めて会う（あう）", "To meet for the first time"], ["初めて見る（みる）", "To see for the first time"], ["初めての経験（けいけん）", "A first experience"]] },
  別に: { en: "particularly", negative: true, note: "In the sense “particularly” it needs a negative ending: 別に〜ない. It can also mean “separately”.", usage: [["別に問題（もんだい）ない", "There is no particular problem"], ["別に気（き）にしない", "To not particularly mind"], ["別に払う（はらう）", "To pay separately"]] },
  決して: { en: "never", negative: true, note: "Always used with a negative ending: 決して〜ない – “never”, “by no means”.", usage: [["決して忘れない（わすれない）", "To never forget"], ["決して諦めない（あきらめない）", "To never give up"], ["決して簡単（かんたん）ではない", "By no means easy"]] },
  滅多に: { en: "rarely", negative: true, note: "Always used with a negative ending: 滅多に〜ない – “rarely”.", usage: [["滅多に会わない（あわない）", "To rarely meet"], ["滅多に怒らない（おこらない）", "To rarely get angry"], ["滅多にない", "Rare; hardly ever happening"]] },
  余り: { en: "very much", negative: true, note: "As an adverb it is usually written in kana (あまり) and used with a negative ending: 余り〜ない – “not very”.", usage: [["余り食べない（たべない）", "To not eat much"], ["余り高くない（たかくない）", "Not very expensive"], ["余り好き（すき）ではない", "To not like very much"]] },
  再び: { en: "again", note: "A more formal, written word than また.", usage: [["再び会う（あう）", "To meet again"], ["再び始まる（はじまる）", "To begin again"], ["再び訪れる（おとずれる）", "To visit again"]] },
  常に: { en: "always", note: "A more formal word than いつも.", usage: [["常に考える（かんがえる）", "To always think"], ["常に正しい（ただしい）", "Always correct"], ["常に努力する（どりょくする）", "To always make an effort"]] },
  非常に: { en: "extremely", note: "A formal word for “very”, used before adjectives. In conversation とても is more common.", usage: [["非常に大きい（おおきい）", "Extremely big"], ["非常に重要（じゅうよう）だ", "To be extremely important"], ["非常に難しい（むずかしい）", "Extremely difficult"]] },
  勿論: { en: "of course", pairs: false, note: "Usually written in kana (もちろん). It can stand alone as an answer.", usage: [["勿論行く（いく）", "To go, of course"], ["勿論です", "Of course"], ["勿論大丈夫（だいじょうぶ）だ", "It is all right, of course"]] },
  丁度: { en: "exactly", note: "Used with times, amounts and moments: 丁度いい – “just right”.", usage: [["丁度いい", "Just right"], ["丁度三時（さんじ）", "Exactly three o’clock"], ["丁度その時（とき）", "Just at that moment"]] },
  大体: { en: "mostly", note: "Used for rough amounts and for things that are true in most cases.", usage: [["大体分かる（わかる）", "To mostly understand"], ["大体同じ（おなじ）だ", "To be more or less the same"], ["大体一時間（いちじかん）", "About one hour"]] },
  段々: { en: "gradually", note: "Goes with changes, especially 〜なる and 〜てくる. Also used with と: 段々と.", usage: [["段々寒く（さむく）なる", "To gradually get cold"], ["段々増える（ふえる）", "To gradually increase"], ["段々と", "Little by little"]] },
  一生懸命: { en: "very hard", note: "Used with or without に. Describes doing something with all one’s effort.", usage: [["一生懸命働く（はたらく）", "To work very hard"], ["一生懸命勉強する（べんきょうする）", "To study very hard"], ["一生懸命走る（はしる）", "To run as hard as one can"]] },
  一番: { en: "the most", pairs: false, note: "Placed before an adjective it makes the superlative: 一番高い（たかい）– “the most expensive”. As a noun it means “number one”.", usage: [["一番高い（たかい）", "The most expensive"], ["一番好き（すき）な歌（うた）", "One’s favorite song"], ["一番大切（たいせつ）だ", "To be the most important"]] },
  偶然: { en: "by chance", note: "Also used with に: 偶然に. As a noun it means “coincidence”.", usage: [["偶然会う（あう）", "To meet by chance"], ["偶然見つける（みつける）", "To find by chance"], ["偶然の一致（いっち）", "A coincidence"]] },
  先ず: { en: "first", pairs: false, note: "Usually written in kana (まず). Introduces the first step, often followed by 次（つぎ）に – “next”.", usage: [["先ず手（て）を洗う（あらう）", "To wash one’s hands first"], ["先ず考える（かんがえる）", "To think first"], ["先ず最初（さいしょ）に", "First of all"]] },
  益々: { en: "more and more", note: "Used with changes that keep growing: 益々〜なる. Often written in kana (ますます).", usage: [["益々寒く（さむく）なる", "To get colder and colder"], ["益々増える（ふえる）", "To increase more and more"], ["益々難しく（むずかしく）なる", "To become more and more difficult"]] },
  早く: { en: "early", pairs: false, note: "The adverb form of 早い (“early”). It can also urge someone: 早く！ – “Hurry up!”", usage: [["早く起きる（おきる）", "To get up early"], ["早く寝る（ねる）", "To go to bed early"], ["早く帰る（かえる）", "To go home early"]] },
};

/** The user's own examples for the two reference words, always offered first. */
export const WORD_EXAMPLES = {
  暗い: [
    { text: "外は暗くなってきています。", en: "It is getting dark outside.", lines: ["外 – そと – Outside"] },
    { text: "犬は暗い所でも目が見える。", en: "A dog can see in the dark.", lines: ["犬 – いぬ – Dog", "所 – ところ – Place", "目が見える – めがみえる – To be able to see"] },
  ],
  遅い: [
    { text: "この車はとても遅いです。", en: "This car is very slow.", lines: ["この – This", "車 – くるま – Car", "とても – Very"] },
    { text: "今日は電車が遅いです。", en: "The trains are running late today.", lines: ["今日 – きょう – Today", "電車 – でんしゃ – Train"] },
  ],
};
