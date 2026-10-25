For the currently open file, and its Git diff against the main branch when one exists, write a very short brief. Do not explain basic syntax.

Write the brief in the user's interaction language: the language they are using in this conversation. A user writing in Chinese gets the brief in Chinese.

1. **Role**: one sentence on what this file does in the product.
2. **State and side effects**: which external state, database, cache, or events it changes.
3. **Cross-boundary dependencies**: which other modules or domain objects it pulls in, and whether any dependency looks reversed or out of bounds.
4. **Assumptions and boundaries**: conditions the code treats as already true, such as concurrency, call order, or data integrity.
