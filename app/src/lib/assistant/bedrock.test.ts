// @vitest-environment node
import { InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it, vi } from "vitest";
import { EMBED_MODEL_ID, buildEmbedBody, embed, parseEmbeddings } from "@/lib/assistant/bedrock";

const vector = (fill: number, length = 1024) => Array.from({ length }, () => fill);

function fakeBedrock(responseBody: unknown) {
  const send = vi.fn(async (_command: unknown) => ({ body: new TextEncoder().encode(JSON.stringify(responseBody)) }));
  return { send };
}

describe("buildEmbedBody", () => {
  it("asks for float embeddings of the given input type and truncates long text at the end", () => {
    expect(JSON.parse(buildEmbedBody(["susah tidur"], "search_query"))).toEqual({
      texts: ["susah tidur"],
      input_type: "search_query",
      truncate: "END",
    });
  });

  it("refuses an empty batch or more than 96 texts", () => {
    expect(() => buildEmbedBody([], "search_document")).toThrow(RangeError);
    expect(() => buildEmbedBody(Array.from({ length: 97 }, () => "x"), "search_document")).toThrow(RangeError);
    expect(() => buildEmbedBody(Array.from({ length: 96 }, () => "x"), "search_document")).not.toThrow();
  });
});

describe("parseEmbeddings", () => {
  it("reads the default embeddings_floats shape", () => {
    expect(parseEmbeddings({ embeddings: [vector(0.1), vector(0.2)], response_type: "embeddings_floats" }, 2))
      .toEqual([vector(0.1), vector(0.2)]);
  });

  it("reads the typed shape returned when embedding_types is sent", () => {
    expect(parseEmbeddings({ embeddings: { float: [vector(0.3)] } }, 1)).toEqual([vector(0.3)]);
  });

  it.each([
    ["a vector with the wrong dimension", { embeddings: [vector(0.1, 1023)] }],
    ["a missing embeddings field", { id: "x" }],
    ["fewer vectors than texts", { embeddings: [] }],
    ["a non-numeric value", { embeddings: [[...vector(0.1, 1023), "x"]] }],
    ["a non-finite value", { embeddings: [[...vector(0.1, 1023), null]] }],
  ])("rejects %s", (_label, body) => {
    expect(() => parseEmbeddings(body, 1)).toThrow("Respons embedding tidak valid.");
  });
});

describe("embed", () => {
  it("invokes the Cohere multilingual model as JSON and returns one vector per text", async () => {
    const bedrock = fakeBedrock({ embeddings: [vector(0.5)], response_type: "embeddings_floats" });

    await expect(embed(["cemas sebelum ujian"], "search_query", bedrock)).resolves.toEqual([vector(0.5)]);

    const command = bedrock.send.mock.calls[0][0] as unknown as InvokeModelCommand;
    expect(command).toBeInstanceOf(InvokeModelCommand);
    expect(command.input).toMatchObject({ modelId: EMBED_MODEL_ID, contentType: "application/json", accept: "application/json" });
    expect(JSON.parse(command.input.body as string)).toEqual({
      texts: ["cemas sebelum ujian"],
      input_type: "search_query",
      truncate: "END",
    });
  });
});
