import { PopsNotFoundError } from "@/lib/pops/errors";
import { readIdeaResearch } from "@/lib/pops/obsidian";
import { requireOwner } from "@/lib/pops/session";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  try {
    const research = await readIdeaResearch((await params).id);
    return Response.json(research, { headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="pops-obsidian-research.json"',
    } });
  } catch (error) {
    if (error instanceof PopsNotFoundError) return new Response(null, { status: 404 });
    throw error;
  }
}
