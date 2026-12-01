/* Chat tab: private messages between two members.
 *   #chat
 * Conversations arrive with the chat update; until then this says what is
 * coming. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  KD.views.chat = {
    render: function (main) {
      main.appendChild(h('header.page', h('h1#chat-title', 'Chat')));
      main.appendChild(h('div.empty#chat-empty',
        h('p', 'No messages yet.'),
        h('p.sub', 'Message any member one to one. Only the two of you can read it.')));
    }
  };
})();
