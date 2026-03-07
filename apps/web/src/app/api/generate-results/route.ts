import { generateText } from "ai";
import { z } from "zod";

export const maxDuration = 30;

const requestSchema = z.object({
  sessionId: z.string().uuid(),
  query: z.string(),
  criteria: z.array(z.string()),
});

type GeneratedResult = {
  id: string;
  values: Record<string, string>;
};

export async function POST(request: Request) {
  const body: unknown = await request.json();
  const parsed = requestSchema.safeParse(body);

  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid request" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { query, criteria } = parsed.data;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const prompt = `Generate 5 realistic mock search results for the query: "${query}"

Each result should have values for these columns: ${criteria.join(", ")}

Return a JSON array of objects where each object has these exact keys: ${criteria.join(", ")}

The values should be realistic and varied. For URLs, use placeholder domains like example.com, sample.org, etc.

Return ONLY the JSON array, no other text.`;

        const result = await generateText({
          model: "gpt-4o-mini",
          prompt,
        });

        let results: GeneratedResult[] = [];
        try {
          const parsed = JSON.parse(result.text) as Record<string, string>[];
          results = parsed.map((item, index) => ({
            id: `result-${index + 1}`,
            values: item,
          }));
        } catch {
          // If parsing fails, generate placeholder results
          results = Array.from({ length: 5 }, (_, i) => ({
            id: `result-${i + 1}`,
            values: Object.fromEntries(
              criteria.map((c) => [c, `Sample ${c.toLowerCase()} ${i + 1}`]),
            ),
          }));
        }

        // Stream results one by one with a small delay for effect
        for (const result of results) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(result)}\n\n`),
          );
          // Small delay between results
          await new Promise((resolve) => setTimeout(resolve, 200));
        }

        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (error) {
        console.error("Generate results error:", error);
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ error: "Failed to generate results" })}\n\n`,
          ),
        );
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
