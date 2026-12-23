import { Chat } from "./caso/chat.tsx";

export default function HomePage() {
  return (
    <div className="chat-page">
      <h1>Contanos qué pasó</h1>
      <Chat />
    </div>
  );
}
