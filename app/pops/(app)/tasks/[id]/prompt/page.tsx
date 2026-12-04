import { redirect } from "next/navigation";

export default async function PreviousPromptPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/pops/tasks/${(await params).id}#run`);
}
