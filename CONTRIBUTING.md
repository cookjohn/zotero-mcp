# Contributing to Zotero MCP

For a bug report, include the Zotero, plugin and client versions, your operating system, a minimal reproduction and the expected result. Remove API keys, session IDs and personal library data from logs and screenshots. Use [private vulnerability reporting](https://github.com/cookjohn/zotero-mcp/security/advisories/new) for sensitive reports.

## Develop and test

Start a topic branch from the latest `main`. Use Node.js 22.13 or newer. Run the following commands from the repository root.

```sh
cd zotero-mcp-plugin
npm ci
npm run test:unit
npm run build
```

The build runs TypeScript checks and produces `.scaffold/build/zotero-mcp-plugin.xpi`. Test UI or runtime changes with a disposable Zotero profile and a separate data directory. For changes to indexing or uploads, use synthetic documents and describe any external services involved. Mention which checks used mocks and which ran in Zotero.

## Name the change

Write PR titles and commit subjects in Conventional Commits format. Use `type(scope): short description`, or omit the scope for a repository-wide change. Common types include `feat`, `fix`, `docs`, `refactor`, `test`, `ci` and `chore`. Choose an existing module name for the scope.

- `fix(mcp): handle empty tool responses`
- `feat(semantic): expose the PDF character limit`
- `docs: explain how to install the XPI`

Leave tool-generated prefixes such as `[AI Generated]` out of titles. If you describe assistance from a tool, put that information in the PR body or a commit trailer.

## Submit a pull request

Keep unrelated changes separate. Link the issue and use the PR template to summarize the behavior, verification and remaining limitations. Use `Closes #123` when the PR resolves the whole issue and `Refs #123` for partial work. For changes to settings or stored data, explain how to revert safely.
