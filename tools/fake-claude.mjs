/* An offline stand-in for Claude, for testing the mood reader's plumbing
   (server function, Encore, the panel, the Home card) without an API key.
   It is NOT a model: it looks for a few keywords in the session and
   returns one of three fixed lists. Its replies say model: "offline-stand-in"
   so they are never mistaken for Claude's.

   fakeClient() → { beta: { messages: { create(params) } } } */

const LISTS = {
  fired: {
    mood: { label: 'fired-up motivational', feeling: 'motivational', energy: 'high', language: 'hindi', era: '2000s-2010s bollywood', scene: 'working out' },
    confidence: 0.8,
    why: 'Sports-film anthems, played through: a fired-up, push-harder mood.',
    picks: [
      ['Aarambh Hai Prachand', 'Piyush Mishra', 'Gulaal'],
      ['Zinda', 'Siddharth Mahadevan', 'Bhaag Milkha Bhaag'],
      ['Kar Har Maidaan Fateh', 'Sukhwinder Singh', 'Sanju'],
      ['Chak De India', 'Sukhwinder Singh', 'Chak De! India'],
      ['Dangal', 'Daler Mehndi', 'Dangal'],
      ['Sultan', 'Sukhwinder Singh', 'Sultan'],
      ['Lakshya', 'Shankar Mahadevan', 'Lakshya'],
      ['Ziddi Dil', 'Vishal Dadlani', 'Mary Kom'],
      ['Dhaakad', 'Raftaar', 'Dangal'],
      ['Brothers Anthem', 'Vishal Dadlani', 'Brothers']
    ]
  },
  romantic: {
    mood: { label: 'late-night romantic', feeling: 'romantic', energy: 'low', language: 'hindi', era: '2010s bollywood', scene: 'unwinding' },
    confidence: 0.75,
    why: 'Soft Arijit-era love songs kept to the end.',
    picks: [
      ['Tum Hi Ho', 'Arijit Singh', 'Aashiqui 2'],
      ['Raabta', 'Arijit Singh', 'Agent Vinod'],
      ['Kesariya', 'Arijit Singh', 'Brahmastra'],
      ['Tera Ban Jaunga', 'Akhil Sachdeva', 'Kabir Singh'],
      ['Pehli Nazar Mein', 'Atif Aslam', 'Race'],
      ['Agar Tum Saath Ho', 'Alka Yagnik', 'Tamasha'],
      ['Tum Se Hi', 'Mohit Chauhan', 'Jab We Met'],
      ['Raataan Lambiyan', 'Jubin Nautiyal', 'Shershaah'],
      ['Hawayein', 'Arijit Singh', 'Jab Harry Met Sejal'],
      ['Janam Janam', 'Arijit Singh', 'Dilwale']
    ]
  },
  mixed: {
    mood: { label: 'easy favourites', feeling: 'mixed', energy: 'medium', language: 'hindi', era: 'current hits', scene: '' },
    confidence: 0.4,
    why: 'Too early to tell: a mix of well-loved Hindi songs.',
    picks: [
      ['Kesariya', 'Arijit Singh', 'Brahmastra'],
      ['Kala Chashma', 'Badshah', 'Baar Baar Dekho'],
      ['Raataan Lambiyan', 'Jubin Nautiyal', 'Shershaah'],
      ['Zinda', 'Siddharth Mahadevan', 'Bhaag Milkha Bhaag'],
      ['Tum Hi Ho', 'Arijit Singh', 'Aashiqui 2'],
      ['London Thumakda', 'Labh Janjua', 'Queen'],
      ['Ilahi', 'Arijit Singh', 'Yeh Jawaani Hai Deewani'],
      ['Kar Har Maidaan Fateh', 'Sukhwinder Singh', 'Sanju'],
      ['Pehli Nazar Mein', 'Atif Aslam', 'Race'],
      ['Gallan Goodiyaan', 'Shankar Mahadevan', 'Dil Dhadakne Do']
    ]
  }
};

function choose(text) {
  var t = text.toLowerCase();
  if (/milkha|lakshya|chak de|dangal|sultan|zinda|maidaan|gold|83|mary kom|workout|running/.test(t)) return 'fired';
  if (/tum hi ho|raabta|kesariya|saiyaara|ishq|pyaar|tera|romantic|agar tum|janam/.test(t)) return 'romantic';
  return 'mixed';
}

export function fakeClient() {
  return {
    beta: {
      messages: {
        async create(params) {
          var text = params.messages.map(function (m) { return typeof m.content === 'string' ? m.content : ''; }).join('\n');
          var session = text.toLowerCase();
          var L = LISTS[choose(text)];
          var reply = {
            mood: L.mood, confidence: L.confidence, shift: false, why: L.why,
            // like Claude is asked to: nothing already in the session
            picks: L.picks.filter(function (p) { return session.indexOf('"' + p[0].toLowerCase() + '"') < 0; })
              .map(function (p) { return { title: p[0], artist: p[1], film: p[2], why: 'offline stand-in pick' }; }),
            avoid: L.mood.feeling === 'motivational' ? ['english songs', 'slow ballads'] : []
          };
          await new Promise(function (r) { setTimeout(r, 400); });
          return {
            model: 'offline-stand-in', stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify(reply) }],
            usage: { input_tokens: 0, output_tokens: 0 }
          };
        }
      }
    }
  };
}
