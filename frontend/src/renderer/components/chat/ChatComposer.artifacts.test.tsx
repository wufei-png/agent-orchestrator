import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Activity } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtifactGroup } from "../../lib/artifacts";
import { TooltipProvider } from "../ui/tooltip";
import { lexicalEditorText, typeInLexicalEditor } from "../../test/lexical";
import { ChatComposer } from "./ChatComposer";

const mocks = vi.hoisted(() => ({ groups: [] as ArtifactGroup[] }));

vi.mock("../../hooks/useAllArtifacts", () => ({
	useAllArtifacts: () => ({ groups: mocks.groups, workspaceQuery: { isLoading: false } }),
}));
vi.mock("../../hooks/useCloudCp", () => ({
	useCloudCp: () => ({ client: {}, ready: false, baseUrl: "", userId: "" }),
}));

beforeEach(() => {
	window.localStorage.clear();
	mocks.groups = [{
		id: "p1",
		name: "acme-web",
		isScratchpad: false,
		cloud: false,
		rows: [{ path: "out/notes.md", name: "notes.md", kind: "markdown", updatedAt: new Date().toISOString(), sessionId: "s9", sessionTitle: "Docs", projectId: "p1", rawUrl: "http://127.0.0.1:1/raw/notes.md" }],
	}];
	vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("# hello", { headers: { "content-type": "text/markdown" } }));
});

afterEach(() => vi.restoreAllMocks());

describe("ChatComposer artifact picker", () => {
	it("keeps the plain attach button without the picker", () => {
		render(<ChatComposer onSend={vi.fn()} onStageAttachments={vi.fn()} />, { wrapper: TooltipProvider });
		expect(screen.getByRole("button", { name: "Attach a file" })).toBeInTheDocument();
	});

	it("attaches a picked artifact as a file with the message", async () => {
		const onSend = vi.fn();
		render(<ChatComposer draftSessionId="composer-artifact-pick" onSend={onSend} holdAttachments artifactPicker />, { wrapper: TooltipProvider });
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /Artifacts/ }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /notes\.md/ }));
		await screen.findByLabelText("Remove notes.md");
		expect(globalThis.fetch).toHaveBeenCalledWith("http://127.0.0.1:1/raw/notes.md", expect.anything());

		await typeInLexicalEditor(screen.getByLabelText("Message the agent"), "summarise");
		await userEvent.click(screen.getByLabelText("Message the agent"));
		await userEvent.keyboard("{Enter}");
		await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
		expect(onSend.mock.calls[0]?.[1]).toEqual([{ mimeType: "text/markdown", data: btoa("# hello"), name: "notes.md" }]);
	});

	it("says which artifact could not be read", async () => {
		vi.mocked(globalThis.fetch).mockImplementation(async () => new Response("", { status: 500 }));
		render(<ChatComposer draftSessionId="composer-artifact-fail" onSend={vi.fn()} holdAttachments artifactPicker />, { wrapper: TooltipProvider });
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /Artifacts/ }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /notes\.md/ }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add notes.md");
		// Typing (a key press in the box) clears the stale error.
		fireEvent.keyDown(screen.getByLabelText("Message the agent"), { key: "x" });
		await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
	});

	it("waits for an artifact still being read before sending", async () => {
		let finish!: (response: Response) => void;
		vi.mocked(globalThis.fetch).mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
		const onSend = vi.fn();
		render(<ChatComposer draftSessionId="composer-artifact-slow" onSend={onSend} holdAttachments artifactPicker />, { wrapper: TooltipProvider });
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /Artifacts/ }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /notes\.md/ }));
		expect(await screen.findByRole("status")).toHaveTextContent("Adding artifacts (1)");

		await typeInLexicalEditor(screen.getByLabelText("Message the agent"), "summarise");
		await userEvent.click(screen.getByLabelText("Message the agent"));
		await userEvent.keyboard("{Enter}");
		expect(onSend).not.toHaveBeenCalled();
		finish(new Response("# hello", { headers: { "content-type": "text/markdown" } }));
		await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
		expect(onSend.mock.calls[0]?.[1]).toEqual([{ mimeType: "text/markdown", data: btoa("# hello"), name: "notes.md" }]);
	});

	it("reopens the + menu on its own rows after an artifact was added", async () => {
		render(<ChatComposer draftSessionId="composer-artifact-reopen" onSend={vi.fn()} holdAttachments artifactPicker />, { wrapper: TooltipProvider });
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /Artifacts/ }));
		const search = await screen.findByRole("searchbox", { name: "Search artifacts" });
		await userEvent.type(search, "notes{Enter}");
		await screen.findByLabelText("Remove notes.md");
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		expect(await screen.findByRole("menuitem", { name: /Files/ })).toBeInTheDocument();
	});

	it("stops the send and keeps the draft when an artifact it waited for can't be read", async () => {
		let fail!: () => void;
		vi.mocked(globalThis.fetch).mockImplementation(() => new Promise<Response>((resolve) => { fail = () => resolve(new Response("", { status: 500 })); }));
		const onSend = vi.fn();
		render(<ChatComposer draftSessionId="composer-artifact-send-fail" onSend={onSend} holdAttachments artifactPicker />, { wrapper: TooltipProvider });
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /Artifacts/ }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /notes\.md/ }));
		const field = screen.getByLabelText("Message the agent");
		await userEvent.click(field);
		await typeInLexicalEditor(field, "summarise");
		await userEvent.click(field);
		await userEvent.keyboard("{Enter}");
		await act(async () => fail());
		expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add notes.md");
		expect(onSend).not.toHaveBeenCalled();
		expect(lexicalEditorText(screen.getByLabelText("Message the agent"))).toBe("summarise");
	});

	it("keeps a batch's read error shown when its other artifacts attach", async () => {
		mocks.groups[0]!.rows.push({ path: "out/broken.csv", name: "broken.csv", kind: "file", updatedAt: new Date(Date.now() - 1000).toISOString(), sessionId: "s9", sessionTitle: "Docs", projectId: "p1", rawUrl: "http://127.0.0.1:1/raw/broken.csv" });
		vi.mocked(globalThis.fetch).mockImplementation(async (input) => String(input).includes("broken")
			? new Response("", { status: 500 })
			: new Response("# hello", { headers: { "content-type": "text/markdown" } }));
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
			const height = this.id === "artifact-browse-list" ? 600 : 44;
			return { top: 0, left: 0, right: 500, bottom: height, width: 500, height, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
		});
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
		render(<ChatComposer draftSessionId="composer-artifact-partial" onSend={vi.fn()} holdAttachments artifactPicker />, { wrapper: TooltipProvider });
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /Artifacts/ }));
		await userEvent.click(await screen.findByRole("menuitem", { name: "Browse all artifacts…" }));
		const list = await screen.findByRole("listbox");
		await userEvent.click(await within(list).findByText("notes.md"));
		await userEvent.click(within(list).getByText("broken.csv"));
		await userEvent.click(screen.getByRole("button", { name: "Add 2" }));
		await screen.findByLabelText("Remove notes.md");
		expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add broken.csv");
	});

	it("attaches a read that lands while the chat is hidden once it shows again", async () => {
		let finish!: () => void;
		vi.mocked(globalThis.fetch).mockImplementation(() => new Promise<Response>((resolve) => { finish = () => resolve(new Response("# hello", { headers: { "content-type": "text/markdown" } })); }));
		const ui = (mode: "visible" | "hidden") => (
			<TooltipProvider>
				<Activity mode={mode}>
					<ChatComposer draftSessionId="composer-artifact-hidden" onSend={vi.fn()} holdAttachments artifactPicker />
				</Activity>
			</TooltipProvider>
		);
		const view = render(ui("visible"));
		await userEvent.click(screen.getByRole("button", { name: "Add" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /Artifacts/ }));
		await userEvent.click(await screen.findByRole("menuitem", { name: /notes\.md/ }));
		view.rerender(ui("hidden"));
		await act(async () => finish());
		view.rerender(ui("visible"));
		await screen.findByLabelText("Remove notes.md");
		expect(screen.queryByText(/Adding artifacts/)).toBeNull();
	});
});
