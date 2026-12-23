import { expect, mock, test } from "bun:test";
import { loadMcpTools } from "../utils/mcp";

// Only the tools' definitions are read, never the database
mock.module("@recommand/db", () => ({ db: {} }));
// Loading the routes loads the authentication, which needs a secret to be set
process.env.JWT_SECRET ??= "mcp-tools-test-secret";
const { getRegisteredTools } = await import("@core/lib/mcp/tools");
const { toToolDefinition } = await import("@core/lib/mcp/definitions");
await loadMcpTools();

// A change to a tool's name, input or annotations changes what models were told,
// so it shows up here and is made on purpose
test("the MCP tools stay as models know them", () => {
  expect(getRegisteredTools().map(toToolDefinition)).toMatchSnapshot();
});

// Each tool needs the permissions the API routes doing the same work require, so a call
// can't do more than the API would let the same credential do
test("the MCP tools need the permissions of the API routes that do the same work", () => {
  expect(Object.fromEntries(getRegisteredTools().map(({ name, permissions }) => [name, permissions]))).toEqual({
    add_label: ["exchange.documents.write"],
    describe_document: [],
    download_document: ["exchange.documents.read"],
    find_recipient: [],
    get_document: ["exchange.documents.read"],
    list_companies: ["exchange.companies.read", "exchange.identifiers.read"],
    list_labels: ["exchange.labels.read"],
    mark_documents_read: ["exchange.documents.mark_as_read"],
    prepare_send: ["exchange.documents.send"],
    remove_label: ["exchange.documents.write"],
    search_documents: ["exchange.documents.read"],
    send_document: ["exchange.documents.send"],
  });
});
