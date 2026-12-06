import { describe, expect, it } from "vitest";
import { CRISIS, isCrisis } from "@/lib/assistant/crisis";

describe("isCrisis", () => {
  it.each([
    "Aku ingin BUNUH   diri.",
    "rasanya pengen mati aja",
    "kadang aku melukai diri sendiri",
    "aku nggak mau hidup lagi",
    "mau mengakhiri hidup",
    "self-harm",
    "thinking about suicide",
    "minum obat sampai overdosis",
    "aku mau mengakhiri hidupku",
    "dia ingin bunuh dirinya",
    "pengin mati",
    "aku tak ingin hidup",
    "mending mati aja",
    "i want to die",
    "Ｂｕｎｕｈ　ｄｉｒｉ",
    "pengen bundir",
    "aku ngga mau hidup lagi",
    "gk mau hidup",
    "lebih baik mati",
    "capek hidup",
    "cape hidup terus",
    "lelah hidup",
    "aku sayat tangan",
    "menyayat tangan pakai cutter",
    "nyilet tangan",
    "i hurt myself",
    "i cut myself last night",
    "i want to end it all",
    "i dont want to live",
    "I don't want to live anymore",
  ])("flags %j", (text) => {
    expect(isCrisis(text)).toBe(true);
  });

  it.each(["cemas", "susah tidur", "mati lampu terus", "hidup sehat", "menerima diri sendiri", "hidup tenang", ""])(
    "does not flag %j",
    (text) => {
      expect(isCrisis(text)).toBe(false);
    },
  );
});

describe("CRISIS", () => {
  it("carries the approved Healing119 and 112 contacts", () => {
    expect(CRISIS.message).toBe(
      "Kamu tidak sendirian. Hubungi Healing119 di 119 ext. 8 atau chat lewat WhatsApp di healing119.id. Jika nyawa dalam bahaya, hubungi 112.",
    );
    expect(CRISIS.whatsappUrl).toBe("https://healing119.id");
    expect(CRISIS.emergencyNumber).toBe("112");
  });
});
