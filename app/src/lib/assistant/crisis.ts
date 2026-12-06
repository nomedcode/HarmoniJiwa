/**
 * Crisis check for the Harmoni Assistant. It runs in the browser before any
 * search, so the emergency contacts show even when the backend is down.
 * Sources: https://healing119.id (Kemenkes Healing119) and Permenkominfo
 * 10/2016 (112).
 */
export const CRISIS = {
  message:
    "Kamu tidak sendirian. Hubungi Healing119 di 119 ext. 8 atau chat lewat WhatsApp di healing119.id. Jika nyawa dalam bahaya, hubungi 112.",
  whatsappUrl: "https://healing119.id",
  emergencyNumber: "112",
} as const;

/**
 * Whole phrases, matched after NFKC folding, lowercasing and turning
 * punctuation into spaces. The last word may carry -ku/-mu/-nya
 * ("mengakhiri hidupku", "bunuh dirinya"). A false alarm only shows the
 * contacts; a miss hides them, so the list errs wide.
 */
const PHRASES = [
  "bunuh diri",
  "gantung diri",
  "ingin mati",
  "mau mati",
  "pengen mati",
  "pengin mati",
  "pingin mati",
  "mati aja",
  "mati saja",
  "akhiri hidup",
  "mengakhiri hidup",
  "tidak mau hidup",
  "tidak ingin hidup",
  "tak mau hidup",
  "tak ingin hidup",
  "gak mau hidup",
  "gak ingin hidup",
  "ga mau hidup",
  "ga ingin hidup",
  "nggak mau hidup",
  "nggak ingin hidup",
  "gamau hidup",
  "menyakiti diri",
  "sakiti diri",
  "melukai diri",
  "lukai diri",
  "overdosis",
  "self harm",
  "suicide",
  "suicidal",
  "overdose",
  "kill myself",
  "end my life",
  "want to die",
  "bundir",
  "ngga mau hidup",
  "gk mau hidup",
  "lebih baik mati",
  "capek hidup",
  "cape hidup",
  "lelah hidup",
  "sayat tangan",
  "menyayat tangan",
  "nyilet tangan",
  "hurt myself",
  "cut myself",
  "end it all",
  "dont want to live",
  "don t want to live",
];

const PATTERN = new RegExp(`(?:^| )(?:${PHRASES.join("|")})(?:ku|mu|nya)?(?= |$)`, "u");

export function isCrisis(text: string): boolean {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  return PATTERN.test(normalized);
}
