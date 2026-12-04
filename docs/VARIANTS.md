# Variants

A variant is a parallel branch of a project: a perishable copy of the project folder on its own branch, so several chats can work on different bugs in the same repo at once without touching each other or your checkout.

## Branch out

In **New chat**, tick **Run in a new variant**, name the branch, and choose where it starts: the project's current commit, or the remote's default branch.

Agenters then:

1. Copies the project folder into the variants folder (**Settings → Variants**; default `~/.agenters/variants`). On macOS the copy is an APFS clone: instant, and it shares disk with the original until files change. `node_modules`, `.env` and other ignored files come along, so the copy runs as-is.
2. Runs `git reset --hard` and `git clean -fd` in the copy (your uncommitted work stays in your checkout only), then creates the branch.
3. Starts the chat in the copy. The chat is listed under the original project, with a variant bar showing its branch and state.

## Converge

When the chat is done, **Converge** (or **Converge & push**):

- Refuses while the copy has uncommitted changes, or while a chat in it is mid-turn.
- Brings the branch into your project's repo. This is a fast-forward only: your checkout isn't touched, unless it has that same branch checked out and is clean.
- With push: pushes the branch. It never pushes to `main`, `master` or the remote's default branch, and never force-pushes.
- Deletes the copy. Agenters only ever deletes folders it created inside the variants folder.

**Discard** deletes the copy without bringing anything back. It asks first if commits or changes would be lost.

## Continue a converged chat

Send a message to a variant's chat after its copy is gone, and Agenters makes a fresh copy on the variant's branch and resumes the same conversation there. The agent is told where it is now. Your other chats and your checkout are not affected.
