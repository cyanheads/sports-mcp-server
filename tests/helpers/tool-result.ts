/**
 * @fileoverview Shared helpers for asserting MCP tool text and structuredContent responses in tests.
 * @module tests/helpers/tool-result
 */

import { expect } from 'vitest';

/** Return the text of the first content block, asserting it is a text block. */
export function firstText(blocks: readonly { readonly type: string }[]): string {
  const [block] = blocks;
  expect(block?.type).toBe('text');
  if (block?.type !== 'text' || !('text' in block) || typeof block.text !== 'string') {
    throw new Error('Expected text content block');
  }
  return block.text;
}

/** Narrow a tool result's structuredContent to a plain object, throwing if absent or non-object. */
export function structured<T extends object = Record<string, unknown>>(result: {
  structuredContent?: unknown;
}): T {
  if (
    typeof result.structuredContent !== 'object' ||
    result.structuredContent === null ||
    Array.isArray(result.structuredContent)
  ) {
    throw new Error('Expected structuredContent object');
  }
  return result.structuredContent as T;
}
