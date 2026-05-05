import 'dotenv/config';
import readline from 'node:readline';

const calculatorTool = {
  type: 'function',
  function: {
    name: 'calculate',
    description:
      'Évalue une expression mathématique et retourne le résultat. Utiliser pour tout calcul arithmétique.',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: "Expression à évaluer, ex: '(15 * 4) / 3' ou '2 ** 32'"
        }
      },
      required: ['expression']
    }
  }
};

function calculate({ expression }) {
  const allowed = /^[0-9+\-*/().\s]+$/;

  if (!allowed.test(expression)) {
    return { error: 'Expression non autorisée.' };
  }

  try {
    const result = Function(`"use strict"; return (${expression})`)();

    if (!Number.isFinite(result)) {
      return { error: 'Résultat invalide.' };
    }

    return { expression, result };
  } catch {
    return { error: 'Expression invalide.' };
  }
}

const weatherTool = {
  type: 'function',
  function: {
    name: 'get_weather',
    description:
      'Récupère la météo actuelle pour une ville donnée. Utiliser quand on parle de météo, température ou conditions climatiques.',
    parameters: {
      type: 'object',
      properties: {
        city: {
          type: 'string',
          description: "Ville, ex: 'Paris', 'London', 'Tokyo'"
        }
      },
      required: ['city']
    }
  }
};

async function get_weather({ city }) {
  try {
    const response = await fetch(
      `https://wttr.in/${encodeURIComponent(city)}?format=j1`
    );

    if (!response.ok) {
      return { error: `Impossible de récupérer la météo pour ${city}` };
    }

    const data = await response.json();
    const current = data.current_condition[0];

    return {
      city,
      temperature_c: Number(current.temp_C),
      feels_like_c: Number(current.FeelsLikeC),
      description: current.weatherDesc[0].value,
      humidity: `${current.humidity}%`,
      wind_kmph: Number(current.windspeedKmph)
    };
  } catch {
    return { error: 'Erreur lors de la récupération de la météo.' };
  }
}

const searchTool = {
  type: 'function',
  function: {
    name: 'web_search',
    description:
      "Recherche des informations récentes sur le web. Utiliser pour des faits actuels, événements récents, prix, données temps réel, ou quand on n'est pas certain d'une information.",
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Requête de recherche, en anglais de préférence'
        }
      },
      required: ['query']
    }
  }
};

async function web_search({ query }) {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
      query
    )}&format=json&no_html=1&skip_disambig=1`;

    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (educational project)'
      }
    });

    if (!response.ok) {
      return { error: `Erreur DuckDuckGo : ${response.status}` };
    }

    const data = await response.json();
    const results = [];

    for (const topic of data.RelatedTopics || []) {
      if (topic.Text && topic.FirstURL) {
        results.push({
          text: topic.Text,
          url: topic.FirstURL
        });
      }

      if (topic.Topics) {
        for (const subTopic of topic.Topics) {
          if (subTopic.Text && subTopic.FirstURL) {
            results.push({
              text: subTopic.Text,
              url: subTopic.FirstURL
            });
          }
        }
      }
    }

    if (results.length > 0) {
      return results.slice(0, 5);
    }

    if (data.AbstractText) {
      return [
        {
          text: data.AbstractText,
          url: data.AbstractURL || null
        }
      ];
    }

    return { message: 'Aucun résultat trouvé.' };
  } catch {
    return { error: 'Erreur lors de la recherche web.' };
  }
}

const tools = [calculatorTool, weatherTool, searchTool];

const toolFunctions = {
  calculate,
  get_weather,
  web_search
};

const conversationHistory = [
  {
    role: 'system',
    content: `
Tu es un assistant utile, clair et concis.
Réponds toujours en français.

Utilise les outils seulement quand c'est nécessaire :
- calculate pour les calculs
- get_weather pour la météo actuelle
- web_search pour les informations récentes ou incertaines

Quand tu utilises web_search, cite les URLs retournées.
Si aucun outil n'est nécessaire, réponds directement.
Ne prétends jamais avoir utilisé un outil si tu ne l'as pas utilisé.
    `.trim()
  }
];

async function runAgent(tools, toolFunctions, userMessage, history) {
  history.push({
    role: 'user',
    content: userMessage
  });

  let iterations = 0;

  while (iterations < 10) {
    iterations++;

    const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.MISTRAL_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'mistral-small-latest',
        messages: history,
        tools,
        tool_choice: 'auto',
        temperature: 0
      })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error(data);
      throw new Error('Erreur API Mistral');
    }

    const choice = data.choices[0];
    const assistantMessage = choice.message;

    console.log(
      `[Agent] Tour ${iterations} — finish_reason: ${choice.finish_reason}`
    );

    history.push(assistantMessage);

    if (choice.finish_reason === 'stop') {
      return assistantMessage.content;
    }

    if (choice.finish_reason === 'tool_calls') {
      const toolResults = await Promise.all(
        assistantMessage.tool_calls.map(async toolCall => {
          const functionName = toolCall.function.name;
          const functionArgs = JSON.parse(toolCall.function.arguments);

          console.log(`[Tool] ${functionName}`, functionArgs);

          const fn = toolFunctions[functionName];

          if (!fn) {
            return {
              role: 'tool',
              tool_call_id: toolCall.id,
              content: JSON.stringify({
                error: `Fonction inconnue : ${functionName}`
              })
            };
          }

          const result = await fn(functionArgs);

          return {
            role: 'tool',
            tool_call_id: toolCall.id,
            content: JSON.stringify(result)
          };
        })
      );

      history.push(...toolResults);
    }
  }

  return 'L’agent a dépassé le nombre maximum d’itérations.';
}

async function chatWithAgent(userMessage) {
  return runAgent(tools, toolFunctions, userMessage, conversationHistory);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function ask(prompt) {
  return new Promise(resolve => rl.question(prompt, resolve));
}

console.log('Agent phase 4 lancé.');
console.log("Tape 'exit' pour quitter.\n");

while (true) {
  const userInput = await ask('Toi > ');

  if (userInput.toLowerCase() === 'exit') {
    rl.close();
    break;
  }

  try {
    const answer = await chatWithAgent(userInput);

    console.log('\nAgent >');
    console.log(answer);
    console.log('');
  } catch (error) {
    console.error('Erreur :', error.message);
  }
}