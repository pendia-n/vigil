const milestoneNotes = {
  6: [
    'Six months is a lovely moment to pause and say thank you. You have kept Vigil alongside you through half a year of plans, changing priorities, and ordinary busy days. We are grateful for every renewal that has made that possible.',
    'Whatever you have been making room for, we hope some of that time has felt like your own. Progress can be quiet. A page written, an idea followed, or a little space to think can matter without anyone else seeing it.',
    'Thank you for giving Vigil a place in your routine. We will keep working to make it a thoughtful companion for the things you choose to do next.'
  ],
  12: [
    'A whole year. Thank you for keeping Vigil with you, and for supporting it through twelve months of possibilities. That continuing trust means a great deal.',
    'A year can hold unfinished projects as well as proud moments. We hope Vigil has helped you find a little room for both the work you care about and the person doing it. There is no perfect way to spend every hour.',
    'Your support helps us keep tending to this small tool. As the next chapter begins, we hope it brings something you are curious to make, learn, or return to. Thank you for letting Vigil be part of it.'
  ],
  15: [
    'Fifteen months into your time with Vigil, we wanted to leave you a fresh note of thanks. It is easy for a renewal to become a receipt in an inbox. To us, it is also a reason to keep caring about the details.',
    'The things worth your attention can change. An old ambition may grow into something new, and a small beginning may become a project you could not have pictured before. We hope Vigil keeps making room for whatever matters to you now.',
    'Thank you for staying with us beyond that first year. Your continued support is appreciated, and we are glad to keep building for you.'
  ],
  21: [
    'Twenty-one months. Before another season slips by, thank you for continuing to support Vigil. This little note is a way to make sure that gratitude reaches you.',
    'We do not know every task on the other side of your focus timer. Perhaps it is something practical, something personal, or something still taking shape. We hope the time you protect gives it a chance to grow.',
    'Thank you for keeping this small companion in your corner. We will keep putting care into it, and we hope your next stretch of time has room for a few things that make you glad you began.'
  ],
  24: [
    'Two years deserves a proper thank you. You have supported Vigil through twenty-four paid months, and that is something we do not take for granted.',
    'There may have been busy seasons, slower ones, changes of direction, and fresh starts along the way. Whatever those years have held, we hope Vigil has offered a little space to choose where your attention goes. The story of that time belongs to you.',
    'Thank you for helping this small tool keep going. We are grateful to have been invited along, and we look forward to making Vigil more useful for the chapters still ahead. Here is to room for what matters to you.'
  ]
};

export function letterCopy({ username = 'friend', month, kind = 'subscription' } = {}) {
  const safeName = String(username || 'friend').slice(0, 64);
  let paragraphs = milestoneNotes[month];
  if (!paragraphs) paragraphs = kind === 'unlock' ? [
    'Thank you for supporting Vigil. Your payment has been confirmed, and this site has been released from the current focus sessions in this browser. The other sites you chose remain blocked.',
    'We built Vigil to help make a little room around the things you care about. Sometimes a day changes shape, and you need to make a different choice. We hope the next part of your day holds something worthwhile, whether it is a useful conversation, a fresh idea, or simply a moment to reset.',
    'Your support helps us keep caring for this small tool. Thank you for being here, and for giving Vigil a place in your day. When you are ready for your next focus session, we will be here.'
  ] : [
    'Thank you for choosing Vigil Plus. Behind this small purchase is something we value very much: your trust that we can help you make room for the things you care about.',
    'Perhaps there is a project you want to finish, something you have been meaning to learn, or simply a little more space to think. Whatever brought you here, we hope Vigil helps that time feel more like your own. You do not have to make every minute productive for it to matter.',
    'Your support helps us keep improving Vigil with care. We are grateful to be a small part of what comes next for you. Start at your own pace, take your breaks, and leave a little room for the unexpected good things, too.'
  ];
  return {
    title: month ? `${month} months, with gratitude.` : 'Thank you for being here.',
    status: month ? 'A letter from Vigil' : kind === 'unlock' ? 'Your site unlock is confirmed' : 'Your Plus access is ready',
    paragraphs: [`Dear ${safeName},`, ...paragraphs, 'With gratitude,\nVigil']
  };
}
