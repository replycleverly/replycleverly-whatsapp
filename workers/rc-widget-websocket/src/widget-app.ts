import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { widgetMiddleware } from '../utils/widget-middleware';
import { handleLiveToken } from '../routes/live-token';
import { handleMessageFeedback } from '../routes/message-feedback';
import { handleSetUser } from '../routes/set-user';
import { handleVoiceEnd, handleVoiceTurn } from '../routes/voice-recording';
const app = new Hono();

app.get('/', (c) => c.redirect('https://www.replycleverly.com', 308));
app.get('/health', (c) => c.json({ status: 'healthy', datetime: new Date().toISOString() }));
app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /'));

const widgetsApp = new Hono();
widgetsApp.get('/', (c) => c.redirect('https://www.replycleverly.com', 308));
widgetsApp.get('/health', (c) => c.json({ status: 'widgets healthy', datetime: new Date().toISOString() }));
widgetsApp.use(
	cors({
		origin: '*',
		allowHeaders: ['Content-Type', 'Authorization'],
		allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
	}),
);
widgetsApp.use(widgetMiddleware());
// NOTE: GET /availability is gone. Widget presence is custody-driven now — the
// AI is always "online" (a local decision, no request), and a human-owned
// conversation reads the assigned agent via /presence/{teamId}/availability
// plus agent_presence / agent_released websocket frames. Nothing needs the
// team-wide online count, which cost a config lookup + a DO round-trip on a
// 35s timer for every visitor on every page.
widgetsApp.post('/set-user', handleSetUser);
// Per-message like / dislike on an AI reply (messages.rating). Behind
// widgetMiddleware, so it needs a valid session token for the conversation.
widgetsApp.post('/message-feedback', handleMessageFeedback);
// Voice call: mints a KB-grounded Gemini Live session for the header call
// button. Behind widgetMiddleware, so it needs a valid session token.
widgetsApp.post('/live-token', handleLiveToken);
// Call record: transcript turns as they happen, then the recording + billing.
widgetsApp.post('/voice/turn', handleVoiceTurn);
widgetsApp.post('/voice/end', handleVoiceEnd);
app.route('/widget', widgetsApp);

export default app;
