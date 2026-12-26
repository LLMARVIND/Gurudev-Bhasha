import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagnoseOffline } from '../src/knowledge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ staticDir = path.resolve(__dirname, '../dist'), aiConfig = readAIConfig(), fetchImpl = fetch } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_request, response) => {
    response.json({ onlineConfigured: Boolean(aiConfig.apiKey && aiConfig.model), model: aiConfig.apiKey ? aiConfig.model : null });
  });

  app.post('/api/troubleshoot', async (request, response) => {
    const problem = typeof request.body?.problem === 'string' ? request.body.problem.trim() : '';
    if (!problem || problem.length > 1000) {
      return response.status(400).json({ error: 'Describe a problem using between 1 and 1000 characters.' });
    }

    if (aiConfig.apiKey && aiConfig.model) {
      try {
        const answer = await requestOnlineDiagnosis(problem, aiConfig, fetchImpl);
        return response.json({ ...answer, source: 'online' });
      } catch (error) {
        console.warn(`Online AI unavailable; using offline guide: ${error.message}`);
      }
    }

    return response.json(diagnoseOffline(problem));
  });

  if (staticDir) {
    app.use(express.static(staticDir));
    app.get('*', (_request, response, next) => {
      response.sendFile(path.join(staticDir, 'index.html'), (error) => {
        if (error) next();
      });
    });
  }

  return app;
}

export function readAIConfig(env = process.env) {
  return {
    apiKey: env.OPENAI_API_KEY?.trim() ?? '',
    baseUrl: (env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  };
}

async function requestOnlineDiagnosis(problem, config, fetchImpl) {
  const endpoint = `${config.baseUrl}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        temperature: 0.3,
        max_tokens: 700,
        messages: [
          {
            role: 'system',
            content: 'You are a careful computer troubleshooting assistant. Give safe, beginner-friendly advice for the user’s own device. Never ask for secrets, recommend disabling security software, or claim to have inspected the device. Return only valid JSON with keys title (string), summary (string), and steps (an array of 3 to 5 short strings).',
          },
          { role: 'user', content: problem },
        ],
      }),
    });
    if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('Provider response did not contain a message');
    const parsed = JSON.parse(content);
    if (
      typeof parsed.title !== 'string' ||
      typeof parsed.summary !== 'string' ||
      parsed.title.length > 120 ||
      parsed.summary.length > 600 ||
      !Array.isArray(parsed.steps) ||
      parsed.steps.length < 3 ||
      parsed.steps.length > 5 ||
      parsed.steps.some((step) => typeof step !== 'string' || step.length > 300)
    ) {
      throw new Error('Provider response did not match the troubleshooting format');
    }
    return { title: parsed.title, summary: parsed.summary, steps: parsed.steps };
  } finally {
    clearTimeout(timer);
  }
}
