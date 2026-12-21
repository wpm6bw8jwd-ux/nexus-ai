const chatMessages = document.getElementById("chat-messages");
const userInput = document.getElementById("user-input");
const sendButton = document.getElementById("send-button");
const typingIndicator = document.getElementById("typing-indicator");
const clearButton = document.getElementById("clear-button");
const quickActions = document.getElementById("quick-actions");

const welcomeMessage = "Hi — I’m your Pocket Pal. What can we tackle today?";
const storageKey = "pocket-pal-history";
let chatHistory = loadHistory();
let isProcessing = false;

function loadHistory() {
	try {
		const saved = JSON.parse(localStorage.getItem(storageKey));
		if (Array.isArray(saved) && saved.length) return saved;
	} catch (error) {
		console.warn("Could not load saved conversation", error);
	}
	return [{ role: "assistant", content: welcomeMessage }];
}

function saveHistory() {
	try {
		localStorage.setItem(storageKey, JSON.stringify(chatHistory));
	} catch (error) {
		console.warn("Could not save conversation", error);
	}
}

function renderHistory() {
	chatMessages.replaceChildren();
	chatHistory.forEach((message) => addMessageToChat(message.role, message.content, false));
	chatMessages.scrollTop = chatMessages.scrollHeight;
}

function resizeInput() {
	userInput.style.height = "38px";
	userInput.style.height = `${Math.min(userInput.scrollHeight, 120)}px`;
	userInput.style.lineHeight = userInput.scrollHeight > 38 ? "1.45" : "38px";
}

userInput.addEventListener("input", resizeInput);
userInput.addEventListener("keydown", (event) => {
	if (event.key === "Enter" && !event.shiftKey) {
		event.preventDefault();
		sendMessage();
	}
});
sendButton.addEventListener("click", sendMessage);

quickActions.addEventListener("click", (event) => {
	const button = event.target.closest("[data-prompt]");
	if (!button) return;
	userInput.value = button.dataset.prompt;
	resizeInput();
	if (!button.dataset.prompt.endsWith(":")) sendMessage();
	else userInput.focus();
});

clearButton.addEventListener("click", () => {
	chatHistory = [{ role: "assistant", content: welcomeMessage }];
	saveHistory();
	renderHistory();
	userInput.focus();
});

async function sendMessage() {
	const message = userInput.value.trim();
	if (!message || isProcessing) return;

	isProcessing = true;
	userInput.disabled = true;
	sendButton.disabled = true;
	quickActions.hidden = true;

	addMessageToChat("user", message);
	chatHistory.push({ role: "user", content: message });
	saveHistory();

	userInput.value = "";
	resizeInput();
	typingIndicator.classList.add("visible");

	try {
		const assistantMessageEl = document.createElement("div");
		assistantMessageEl.className = "message assistant-message";
		assistantMessageEl.innerHTML = "<p></p>";
		chatMessages.appendChild(assistantMessageEl);
		const assistantTextEl = assistantMessageEl.querySelector("p");

		const response = await fetch("/api/chat", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ messages: chatHistory }),
		});
		if (!response.ok) throw new Error(`Chat request failed: ${response.status}`);
		if (!response.body) throw new Error("Response body is unavailable");

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let responseText = "";
		let buffer = "";

		const consume = (text) => {
			for (const data of consumeSseEvents(text).events) {
				if (data === "[DONE]") return true;
				try {
					const jsonData = JSON.parse(data);
					const content = typeof jsonData.response === "string"
						? jsonData.response
						: jsonData.choices?.[0]?.delta?.content || "";
					if (content) {
						responseText += content;
						assistantTextEl.textContent = responseText;
						chatMessages.scrollTop = chatMessages.scrollHeight;
					}
				} catch (error) {
					console.warn("Could not parse streamed response", error);
				}
			}
			return false;
		};

		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				consume(buffer + "\n\n");
				break;
			}
			buffer += decoder.decode(value, { stream: true });
			const parsed = consumeSseEvents(buffer);
			buffer = parsed.buffer;
			for (const data of parsed.events) {
				if (data === "[DONE]") {
					buffer = "";
					done = true;
					break;
				}
				try {
					const jsonData = JSON.parse(data);
					const content = typeof jsonData.response === "string"
						? jsonData.response
						: jsonData.choices?.[0]?.delta?.content || "";
					if (content) {
						responseText += content;
						assistantTextEl.textContent = responseText;
						chatMessages.scrollTop = chatMessages.scrollHeight;
					}
				} catch (error) {
					console.warn("Could not parse streamed response", error);
				}
			}
			if (done) break;
		}

		if (responseText) {
			chatHistory.push({ role: "assistant", content: responseText });
			saveHistory();
		}
	} catch (error) {
		console.error("Error:", error);
		addMessageToChat("assistant", "I couldn’t respond just now. Please try again.");
	} finally {
		typingIndicator.classList.remove("visible");
		isProcessing = false;
		userInput.disabled = false;
		sendButton.disabled = false;
		userInput.focus();
	}
}

function addMessageToChat(role, content, shouldSave = false) {
	const messageEl = document.createElement("div");
	messageEl.className = `message ${role}-message`;
	const paragraph = document.createElement("p");
	paragraph.textContent = content;
	messageEl.appendChild(paragraph);
	chatMessages.appendChild(messageEl);
	chatMessages.scrollTop = chatMessages.scrollHeight;
	if (shouldSave) saveHistory();
}

function consumeSseEvents(buffer) {
	const normalized = buffer.replace(/\r/g, "");
	const events = [];
	let eventEndIndex;
	while ((eventEndIndex = normalized.indexOf("\n\n")) !== -1) {
		const rawEvent = normalized.slice(0, eventEndIndex);
		normalized = normalized.slice(eventEndIndex + 2);
		const dataLines = rawEvent.split("\n")
			.filter((line) => line.startsWith("data:"))
			.map((line) => line.slice("data:".length).trimStart());
		if (dataLines.length) events.push(dataLines.join("\n"));
	}
	return { events, buffer: normalized };
}

renderHistory();
resizeInput();
