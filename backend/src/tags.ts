import { encodeAbiParameters, keccak256, namehash, stringToBytes, type Hex } from "viem";

export const REGISTRY_ELY = keccak256(stringToBytes("ely"));
export const REGISTRY_HL = keccak256(stringToBytes("hl-shadow"));

export type ParsedTag = { tag: string; label: string; suffix: "ely" | "hl"; registryId: Hex; node: Hex; tagHash: Hex };

/**
 * Lowercase ASCII letters, digits and inner hyphens only. Anything else (Unicode, look-alike characters, spaces) is
 * refused rather than normalised, so two different strings can never map to one tag.
 */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export class TagParseError extends Error {}

export function parseTag(input: string): ParsedTag {
  const tag = input.trim().toLowerCase();
  const dot = tag.lastIndexOf(".");
  if (dot <= 0) throw new TagParseError("a tag ends in .ely or .hl");
  const label = tag.slice(0, dot);
  const suffix = tag.slice(dot + 1);
  if (suffix !== "ely" && suffix !== "hl") throw new TagParseError("a tag ends in .ely or .hl");
  if (!LABEL.test(label)) throw new TagParseError("a tag label uses a-z, 0-9 and inner hyphens only");
  // .ely: the registry's id is keccak256 of the bare label. .hl: the shadow registry keys by ERC-137 namehash.
  const registryId = suffix === "ely" ? REGISTRY_ELY : REGISTRY_HL;
  const node = suffix === "ely" ? keccak256(stringToBytes(label)) : namehash(tag);
  return { tag, label, suffix, registryId, node, tagHash: tagHashOf(registryId, node) };
}

export function tagHashOf(registryId: Hex, node: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [registryId, node]));
}
