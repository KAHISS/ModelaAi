import { getDraft } from "@/lib/ai/drafts";
import { fail } from "@/lib/ai/http";
import { AiError } from "@/lib/ai/providers";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const draft = getDraft((await params).id);
  return draft ? Response.json(draft) : fail(new AiError("not_found", "Este modelo expirou ou não existe. Gere de novo no seu cliente MCP.", 404));
}
