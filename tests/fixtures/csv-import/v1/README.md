# Synthetic CSV import fixtures, contract v1.0.0

All rows are fictional and created for tests. The valid set covers quoted text, missing optional values, multiple payments for one order, distinct order/payment statuses and a large exact decimal. It deliberately does not assert that payment amounts match an order or share its currency.

The invalid snippets replace the corresponding file in the valid set: duplicate order IDs, a missing referenced order, an impossible date with unsupported order status and negative decimal, and an unescaped quote in an unquoted customer name. The test suite generates additional malformed-header, encoding, size, date and CSV cases without copying the original dataset. These examples exercise a test-only reference oracle; they do not demonstrate an implemented application parser or upload flow. The future TypeScript parser must independently run the quoting cases and remaining shared contract fixtures.
