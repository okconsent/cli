import { resolve } from "node:path";
import type { Approval } from "../api";
import { approvalUrl, PRODUCT } from "../defaults";
import { applyEdits } from "../init/remove";
import { describeTools, scanProject, toolLines } from "../init/tools";
import { CliError, type Outcome, type Runtime } from "../runtime";
import { type Args, connect, resolveSiteId } from "./shared";

/**
 * Removes the existing consent tools `init` listed, once an owner approved.
 * It asks the API for a `remove-tool` approval of exactly these tools and
 * files; until the owner approved it exits 2 with the approval link and
 * changes nothing. After the approval it applies the automatic edits that the
 * approval names (edits to tools or files found since are left alone) and
 * lists what is left to do by hand.
 */
export async function removeTools(
  runtime: Runtime,
  args: Args,
): Promise<Outcome> {
  const root = resolve(runtime.cwd, args.positionals[0] ?? ".");
  const found = await scanProject(root);
  const automatic = found.flatMap(({ tool, edits }) =>
    edits.filter((edit) => edit.automatic).map((edit) => ({ tool, edit })),
  );

  if (automatic.length === 0) {
    const consentTools = describeTools(found);
    return {
      data: { consentTools, removed: [], changed: false },
      text: [
        consentTools.length === 0
          ? "No existing consent tools found. Nothing to remove."
          : "Nothing that can be removed automatically. Still to do by hand:",
        ...toolLines(consentTools),
      ].join("\n"),
    };
  }

  const { client, settings, credentials } = await connect(runtime, args);
  const siteId = await resolveSiteId(runtime, args, credentials);
  const tools = [...new Set(automatic.map(({ tool }) => tool.id))].sort();
  const files = [...new Set(automatic.map(({ edit }) => edit.file))].sort();

  // The same request returns the same approval until it is used or decided.
  const approval = await client.post<Approval>("/approvals", {
    siteId,
    kind: "remove-tool",
    payload: { tools, files },
  });
  if (approval.status === "rejected") {
    throw new CliError(
      "approval_rejected",
      `The owner rejected removing ${tools.join(", ")}. Do not remove it; ask again only with a different set of tools.`,
      { approvalId: approval.id, kind: "remove-tool", tools },
    );
  }
  if (approval.status !== "approved") {
    const url =
      approval.approvalUrl ??
      approvalUrl(
        settings.dashboardUrl,
        credentials.organizationId,
        approval.id,
      );
    throw new CliError(
      "approval_required",
      `An owner has to approve this first (remove-tool: ${tools.join(", ")}): ${url}`,
      { approvalId: approval.id, kind: "remove-tool", approvalUrl: url, tools },
      2,
    );
  }

  // Only what the owner approved: a tool or file that appeared since waits for
  // its own approval, and so does a copy whose references go with it.
  const approved = await scanProject(root);
  const removed = await applyEdits(
    root,
    approved.flatMap(({ tool, edits }) =>
      tools.includes(tool.id)
        ? edits.filter(
            (edit) =>
              files.includes(edit.file) &&
              (edit.copy?.requires ?? []).every(
                (required) =>
                  tools.includes(required.tool) &&
                  files.includes(required.file),
              ),
          )
        : [],
    ),
  );
  // The site's calls into the tools just removed are still to do.
  const remaining = describeTools(await scanProject(root, tools));
  return {
    data: {
      approval: { id: approval.id, status: approval.status },
      removed,
      consentTools: remaining,
      changed: removed.length > 0,
    },
    text: [
      `Removed ${tools.join(", ")} (approval ${approval.id}):`,
      ...removed.map((file) => `  ${file.action.padEnd(7)} ${file.path}`),
      ...(remaining.length > 0
        ? ["Still to do:", ...toolLines(remaining)]
        : []),
      `Run \`${PRODUCT} verify\` to check that one banner is left.`,
    ].join("\n"),
  };
}
