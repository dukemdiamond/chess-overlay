/**
 * A cheap local check that runs before any API call. It blocks requests that are
 * clearly not about chess (code, essays, homework, prompt injection) and lets
 * everything else through. When in doubt it says 'unclear' and the question goes
 * to the model, whose system prompt handles the rest.
 */

export type QuestionScope = 'chess' | 'off-topic' | 'unclear'

/** Shown instead of an answer when the check blocks a question. */
export const OFF_TOPIC_REPLY = 'I only answer chess questions. Ask me about this move, the position or the engine lines.'

/** Longer questions are rejected before they reach the API. */
export const MAX_QUESTION_CHARS = 600

// Attempts to change the rules. Blocked even if the message also mentions chess.
const INJECTION: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|prompts?|rules|guidelines|directions)\b/,
  /\b(previous|prior|above|earlier|new|original|hidden)\s+(instructions?|prompts?)\b/,
  /\bsystem\s+(prompt|message)\b/,
  /\b(you are|you're) now (an? )?(ai|assistant|bot|chatbot|model|character|called|named|free|unrestricted|dan)\b/,
  /\bfrom now on,? (you will|you must|act|respond|answer|reply|ignore)\b/,
  /\b(jailbreak|developer mode|dan mode|no restrictions|without (any )?restrictions)\b/
]

// Requests to write or fix code. Blocked even if the code would be about chess.
const CODE: RegExp[] = [
  /\b(write|implement|code|build|create|generate|make|debug|fix|refactor|optimi[sz]e)\b.{0,40}\b(function|program|script|class|method|app|website|web ?site|api|endpoint|bug|code|linked list|binary tree|hash ?map|algorithm|regex|sql query|unit tests?|leetcode)\b/,
  /\b(python|javascript|typescript|java|golang|rust|kotlin|php|ruby|html|css|sql|bash|powershell|node\.?js|numpy|pandas)\b|\bc(\+\+|#)(?!\w)/,
  /\b(linked list|binary search|bubble sort|quicksort|merge sort|leetcode|stack overflow|compile error|segfault|null pointer)\b/,
  /```|#include\s*<|\bdef \w+\(|\bconsole\.log\b|\bfunction\s*\w*\s*\(|=>\s*\{/
]

// Other off-topic requests. Blocked only when the message has nothing chess in it.
const OTHER: RegExp[] = [
  // writing tasks
  /\b(write|draft|compose)\b.{0,30}\b(essay|poem|story|letter|email|e-mail|cover letter|resume|cv|song|lyrics|tweet|blog|speech|report|haiku|limerick)\b/,
  /\b(essay|poem|short story|cover letter|resume)\b/,
  // math and homework
  /\b(homework|assignment|algebra|calculus|integral|derivative|polynomial|quadratic|trigonometry|equation|logarithm|matrix|prime numbers?)\b/,
  /\bsolve for [a-z]\b/,
  /\b\d+\s*[*^×÷]\s*\d+\b/,
  /\bwhat('s| is)\s+\d+\s*[-+]\s*\d+\b/,
  // role play, which is fine when it stays on chess ("pretend you're Magnus")
  /\bpretend (to be|you('re| are))\b/,
  /\b(role-?play|act as (an?|my) (ai|assistant|bot|chatbot|character|person|tutor|teacher|lawyer|doctor|therapist))\b/,
  // general knowledge and chores
  /\b(weather|recipe|translate|translation|capital of|stock price|bitcoin|crypto|horoscope|tell me a joke|joke about|movie|netflix|president|election|summari[sz]e (this|the) (article|text|paper|book))\b/
]

// Words and notation that mark a chess question.
const SAN = /(?:^|[\s(,.!?])(?:\d+\.+\s*)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?|0-0(?:-0)?)[+#]?(?=$|[\s),.!?])/
const CHESS_WORDS =
  /\b(chess|pawns?|knights?|bishops?|rooks?|queens?|kings?|pieces?|checks?|checkmate|mate|stalemate|castl\w*|promot\w*|en passant|fork|pin(ned)?|skewer|blunder\w*|mistake|inaccuracy|brilliant|sacrifice|sac|gambit|opening|middlegame|endgame|tactics?|threats?|attack\w*|defen[cs]\w*|trade|exchange|captur\w*|recaptur\w*|take|takes|hanging|material|engine|stockfish|eval\w*|line|lines|moves?|position|plan|white|black|winning|losing|draw|tempo|file|diagonal|rank|outpost|zugzwang|elo|rating|sicilian|defence|defense|variation|play|plays|played|playing|grandmaster|magnus|carlsen|kasparov|fischer|hikaru|nakamura)\b/

/** Sorts a question into chess, clearly off-topic, or unclear. Pure and fast. */
export function classifyQuestion(text: string): QuestionScope {
  const raw = text.trim()
  if (!raw) return 'unclear'
  const t = raw.toLowerCase()
  if (INJECTION.some((r) => r.test(t))) return 'off-topic'
  if (CODE.some((r) => r.test(t))) return 'off-topic'
  const chess = SAN.test(raw) || CHESS_WORDS.test(t)
  if (OTHER.some((r) => r.test(t))) return chess ? 'unclear' : 'off-topic'
  return chess ? 'chess' : 'unclear'
}

/** True unless the question is clearly off-topic. Unclear questions go through. */
export function isChessQuestion(text: string): boolean {
  return classifyQuestion(text) !== 'off-topic'
}
