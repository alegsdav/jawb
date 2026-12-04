import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJobFromUrl } from "@/lib/fetch-job";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns", () => {
  const promises = { lookup };
  return { promises, default: { promises } };
});

const BLOCKED = "That link points to a private or local network address, so it can't be fetched. Paste the job description instead.";
const PAGE = `<html><head><title>Data Intern</title></head><body><p>${"You will build data pipelines in Python and SQL with our analytics team. ".repeat(20)}</p></body></html>`;

let server: Server;
let port: number;
let requests: number;

beforeAll(async () => {
  server = createServer((_req, res) => {
    requests++;
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  requests = 0;
  lookup.mockReset();
  lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]);
  lookup.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
});

describe("fetchJobFromUrl against a DNS-rebinding host", () => {
  it("refuses when the name answers public for the check and 127.0.0.1 for the connection", async () => {
    await expect(fetchJobFromUrl(`http://rebind.example.com:${port}/job`)).rejects.toThrow(BLOCKED);
    expect(requests).toBe(0);
  });
});
