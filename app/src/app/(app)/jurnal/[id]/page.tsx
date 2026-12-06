import type { Metadata } from "next";
import { JournalEntryView } from "@/components/journal/JournalEntry";

// The entry title stays out of metadata: it is private and tab titles leak.
export const metadata: Metadata = {
  title: "Catatan jurnal",
  robots: { index: false, follow: false },
};

export default async function JournalEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JournalEntryView id={id} />;
}
