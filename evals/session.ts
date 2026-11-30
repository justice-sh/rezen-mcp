import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { scopeToSchool } from "../src/data/school-repository.js";
import type { SchoolRepository } from "../src/data/school-repository.js";
import type { DataStore } from "../src/data/store.js";
import { createServer } from "../src/server.js";

/** An MCP client connected to a real `rezen-mcp` server, serving one school. */
export interface Session {
  client: Client;
  close(): Promise<void>;
}

/** Opens a session for a school. Each case gets its own, so no state carries over. */
export type SessionFactory = (schoolId: string) => Promise<Session>;

/** The real server over an in-memory transport: same tools, same descriptions, same errors. */
export async function openServerSession(school: SchoolRepository): Promise<Session> {
  const server = createServer(school);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "rezen-evals", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

/**
 * Sessions over the data store. The school comes from the case, where a real server takes it
 * from a token (ADR-022); everything after that is the same two layers: the school's view
 * over a repository that Postgres limits to that school (ADR-024).
 */
export function storeSessions(store: Pick<DataStore, "repositoryFor">): SessionFactory {
  return (schoolId) => openServerSession(scopeToSchool(store.repositoryFor(schoolId), schoolId));
}
