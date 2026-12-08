import { expect, it } from "vite-plus/test";

import { getPairingTokenFromUrl, stripPairingTokenFromUrl } from "./remote.ts";

it("reads the pairing token from the hash, falling back to the query", () => {
  expect(getPairingTokenFromUrl(new URL("http://localhost/pair#token=hash-token"))).toBe(
    "hash-token",
  );
  expect(getPairingTokenFromUrl(new URL("http://localhost/pair?token=query-token"))).toBe(
    "query-token",
  );
  expect(getPairingTokenFromUrl(new URL("http://localhost/pair"))).toBeNull();
});

it("strips the pairing token from both the hash and the query", () => {
  expect(
    stripPairingTokenFromUrl(
      new URL("http://localhost/pair?token=a&keep=1#token=b&x=2"),
    ).toString(),
  ).toBe("http://localhost/pair?keep=1#x=2");
});
