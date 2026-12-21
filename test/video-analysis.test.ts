import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";

const endpoint = "https://pocket-pal.test/api/video/analyze";
const jpeg = "data:image/jpeg;base64,/9j/2Q==";

function createEnv() {
	return {
		AI: { run: vi.fn(async () => ({ response: "The recording shows a settings screen." })) },
		ASSETS: { fetch: vi.fn() },
	};
}

function createFrame(timestamp = 0) {
	return { timestamp, image: jpeg };
}

async function analyze(body: unknown, env = createEnv()) {
	const response = await worker.fetch(
		new Request(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}),
		env,
	);
	return { response, env };
}

describe("screen recording analysis endpoint", () => {
	it("sends user-selected frames to the vision model and returns its answer", async () => {
		const { response, env } = await analyze({
			question: "What setting is shown?",
			frames: [createFrame(4), createFrame(12)],
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ answer: "The recording shows a settings screen." });
		expect(env.AI.run).toHaveBeenCalledWith(
			"@cf/meta/llama-3.2-11b-vision-instruct",
			expect.objectContaining({
				messages: expect.arrayContaining([
					expect.objectContaining({
						role: "user",
						content: expect.arrayContaining([
							expect.objectContaining({ type: "image_url", image_url: { url: jpeg } }),
						]),
					}),
				]),
			}),
		);
	});

	it("rejects malformed or excessive frame inputs without calling AI", async () => {
		const env = createEnv();
		const invalidRequests = [
			{ question: "", frames: [createFrame()] },
			{ question: "Analyze this", frames: [{ timestamp: 0, image: "https://example.com/frame.jpg" }] },
			{ question: "Analyze this", frames: Array.from({ length: 9 }, (_, index) => createFrame(index)) },
			{ question: "Analyze this", frames: [createFrame(8000)] },
			{ question: "x".repeat(1001), frames: [createFrame()] },
		];

		for (const body of invalidRequests) {
			const { response } = await analyze(body, env);
			expect(response.status).toBe(400);
		}
		expect(env.AI.run).not.toHaveBeenCalled();
	});

	it("rejects oversized request bodies before parsing or calling AI", async () => {
		const env = createEnv();
		const response = await worker.fetch(
			new Request(endpoint, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"content-length": "4500001",
				},
				body: "{}",
			}),
			env,
		);

		expect(response.status).toBe(413);
		expect(env.AI.run).not.toHaveBeenCalled();
	});
});
