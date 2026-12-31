# Changelog

## [0.14.2](https://github.com/WayfarerLabs/agention/compare/v0.14.1...v0.14.2) (2026-12-31)


### Bug Fixes

* **web:** hide rows above a stuck group header in the list beside a thread ([37a9408](https://github.com/WayfarerLabs/agention/commit/37a9408d342d582febf81539e1c8a8f4c60b19eb))

## [0.14.1](https://github.com/WayfarerLabs/agention/compare/v0.14.0...v0.14.1) (2026-12-27)


### Bug Fixes

* **server:** keep an address with a zone whole ([63647be](https://github.com/WayfarerLabs/agention/commit/63647be41ba466d1377b3275c688cd71b71b2f38))
* **web:** show every ask's type, with an icon ([e9da666](https://github.com/WayfarerLabs/agention/commit/e9da6660607c79caf25f615f03eefa9944cdba74))

## [0.14.0](https://github.com/WayfarerLabs/agention/compare/v0.13.3...v0.14.0) (2026-12-27)


### Features

* **agent-plugin:** tell agents how to choose an ask's type ([6fab5dd](https://github.com/WayfarerLabs/agention/commit/6fab5dd96e3c7494d05efaea96aae2e1ecdbf168))
* **api:** have a stopped session give its state with a message ([281deaa](https://github.com/WayfarerLabs/agention/commit/281deaa9ece079626e7dd447c3a0304aad687a90))
* give every ask a type ([bfb6419](https://github.com/WayfarerLabs/agention/commit/bfb6419159e37268d911c17f14fd7c535f149dcc))
* **server:** record the client's address from a proxy the operator names ([fb7d9eb](https://github.com/WayfarerLabs/agention/commit/fb7d9eb2ff3e36b4f3435da7496c7330b0d06641))
* tell agents up front to bring what waits on the operator as an ask ([f7dc4be](https://github.com/WayfarerLabs/agention/commit/f7dc4befe991276dc3d281f50b168e68e10a32d2))
* **web:** have a message look read once it is ([8aed4ac](https://github.com/WayfarerLabs/agention/commit/8aed4ac6e710ee56183f18e93b173c8e92ca92a1))
* **web:** have a session's updates look read once they are ([81417f8](https://github.com/WayfarerLabs/agention/commit/81417f876e9cb7b67e2f7d6c0d61d3bdcb7f3410))


### Bug Fixes

* correct help and API descriptions that lagged behind ([0cb9405](https://github.com/WayfarerLabs/agention/commit/0cb9405bc21cca61fae451eba9d2b46db52e7cbf))
* **server:** refuse an overtaken message as stale before asking for its state ([eeef93a](https://github.com/WayfarerLabs/agention/commit/eeef93a149d97286f0c4ad71151f9b1ffb388252))
* **web:** read a path starting with two slashes as one of this server's ([f37fb65](https://github.com/WayfarerLabs/agention/commit/f37fb6504c3334bd06a7b4a7a396dcac9c525012))
* **web:** read every address as this server's own ([e215f51](https://github.com/WayfarerLabs/agention/commit/e215f5142c8d3e3a7a513f03506d4e9eb82cee00))

## [0.13.3](https://github.com/WayfarerLabs/agention/compare/v0.13.2...v0.13.3) (2026-12-26)


### Bug Fixes

* **web:** keep the order and grouping last chosen ([74b0006](https://github.com/WayfarerLabs/agention/commit/74b0006a62c8d43311f9a0a7ea163f635a6a131f))

## [0.13.2](https://github.com/WayfarerLabs/agention/compare/v0.13.1...v0.13.2) (2026-12-25)


### Bug Fixes

* **web:** keep a press made while a thread's page reads ([804328a](https://github.com/WayfarerLabs/agention/commit/804328a3d81508471c4581d64c547666f56c0bb6)), closes [#384](https://github.com/WayfarerLabs/agention/issues/384)

## [0.13.1](https://github.com/WayfarerLabs/agention/compare/v0.13.0...v0.13.1) (2026-12-24)


### Bug Fixes

* **api:** refuse unknown query parameters and body fields ([202331c](https://github.com/WayfarerLabs/agention/commit/202331c71922c9be4980bea11194288e87a7882f)), closes [#265](https://github.com/WayfarerLabs/agention/issues/265)
* **bridge:** ask the operator again after a rejection only when they say so ([57207b7](https://github.com/WayfarerLabs/agention/commit/57207b72dc9ca8aa987fd6069f6b21ca8efd624e))
* **cli:** let a wait's time run out before its last request ([1262d71](https://github.com/WayfarerLabs/agention/commit/1262d71a50749a459e7c74c6cd77771692f3be8b))

## [0.13.0](https://github.com/WayfarerLabs/agention/compare/v0.12.0...v0.13.0) (2026-12-23)


### Features

* **api:** deliver messages to a client until it acknowledges them ([37a72f4](https://github.com/WayfarerLabs/agention/commit/37a72f4b66b4f8209cdeb20c4f11119aa74d417d))
* **api:** keep a session's wait waiting through its own messages ([a8403e8](https://github.com/WayfarerLabs/agention/commit/a8403e8dafe7d5af0bbc78c12e9769af20c9b452))
* **bridge:** acknowledge nothing by sending a message ([a8403e8](https://github.com/WayfarerLabs/agention/commit/a8403e8dafe7d5af0bbc78c12e9769af20c9b452))
* **bridge:** remind an agent to keep a wait running ([a8403e8](https://github.com/WayfarerLabs/agention/commit/a8403e8dafe7d5af0bbc78c12e9769af20c9b452))
* **cli:** add agention-cli, a command line client for the general API ([ea70492](https://github.com/WayfarerLabs/agention/commit/ea7049257efb28ffed89205ac5be160dd20d349f))
* **cli:** let an agent's session wait with agention-cli ([a8403e8](https://github.com/WayfarerLabs/agention/commit/a8403e8dafe7d5af0bbc78c12e9769af20c9b452))
* **cli:** wake a waiting agent when its session is approved ([09f7234](https://github.com/WayfarerLabs/agention/commit/09f7234b2e85ba12d374c47de241f69143bdbfbe))


### Bug Fixes

* **api:** refuse a key's old wait for the key's own fault first ([acaba44](https://github.com/WayfarerLabs/agention/commit/acaba449e6b4b0011cfb61ee0e35ad2b50283d98))
* **cli:** name the likely cause first when a session has no key ([b4ae8c5](https://github.com/WayfarerLabs/agention/commit/b4ae8c54055baaa7075da0e0138f708943074ed2))
* **cli:** refuse more mistakes before sending, and publish the client first ([d76b26d](https://github.com/WayfarerLabs/agention/commit/d76b26dfbd1593c950aafda4f220be5e5e2af435))
* **web:** parse long Markdown off the page ([40e6b51](https://github.com/WayfarerLabs/agention/commit/40e6b5161c64f06a7f8a2d065f483b689ebc2935))

## [0.12.0](https://github.com/WayfarerLabs/agention/compare/v0.11.0...v0.12.0) (2026-12-18)


### Features

* **api:** let a message say how far its writer read ([4df518b](https://github.com/WayfarerLabs/agention/commit/4df518bca2c862223eebf3276a2524fccde5602a))
* **web:** preview an attached Markdown file rendered ([c5464b8](https://github.com/WayfarerLabs/agention/commit/c5464b81dee573bcd70ca9b44c3810925c93ed58))
* **web:** send answers from the middle of a thread ([ba570eb](https://github.com/WayfarerLabs/agention/commit/ba570ebb056e160e579334112977fe712ec484f6))


### Bug Fixes

* **server:** count only the threads the filters keep when drawing fold headers ([412c6ca](https://github.com/WayfarerLabs/agention/commit/412c6ca277ddc5b696795ff8930291512c9bf385))
* **web:** find the thread above or below again when the list's folds change ([23bfc5a](https://github.com/WayfarerLabs/agention/commit/23bfc5aa3d49dc8e2e547a3be9f12ea3eb2a441e))
* **web:** hold After sending while a message is on its way ([8825cf0](https://github.com/WayfarerLabs/agention/commit/8825cf0cfcce8ceee1271261a030d38b461850e4))
* **web:** leave out a kept fold name a query cannot carry ([373c00b](https://github.com/WayfarerLabs/agention/commit/373c00b757a7bcc3851d031fcb1707fd11566762))
* **web:** start remembering where tabs are left as the signed-in page commits ([7799fc0](https://github.com/WayfarerLabs/agention/commit/7799fc0930b2fc517af4112d7c5ed51fd0ebab93))

## [0.11.0](https://github.com/WayfarerLabs/agention/compare/v0.10.0...v0.11.0) (2026-12-15)


### ⚠ BREAKING CHANGES

* **api:** a client stating general API version 10 or 11 now gets 403 insufficient_scope, not 404 not_found, for a call outside its scopes or one the authorization policy refuses.

### Features

* **api:** answer a call the credential cannot make with 403 insufficient_scope ([3ef6fd6](https://github.com/WayfarerLabs/agention/commit/3ef6fd60c4b0524b82170c32a7400bdca84fd9bc)), closes [#340](https://github.com/WayfarerLabs/agention/issues/340)
* **api:** leave threads out of an action on every thread that matches ([2205ac4](https://github.com/WayfarerLabs/agention/commit/2205ac42d37cd279498e101afec2034bc7a9dd4a))
* confirm a shorter audit retention with no sink, asked in Settings ([4a293cc](https://github.com/WayfarerLabs/agention/commit/4a293ccbaafca2674ec5d6dddd739fda7f7ee1fe))
* **server:** keep audit events 30 days by default, never removing the last copy unwarned ([d20d2ab](https://github.com/WayfarerLabs/agention/commit/d20d2ab7be5c3a6fdf776e743934fd4cde97e5c9))
* **server:** move a paused audit sink past the one event it refused ([e197282](https://github.com/WayfarerLabs/agention/commit/e19728299a338e853ca7a3dedaec45a9b02134e0))
* **server:** set the audit log's retention in Settings ([d85eb52](https://github.com/WayfarerLabs/agention/commit/d85eb52d772536ee9d18f85655f11c51730e7e89))
* **server:** ship the audit log over OTLP ([7268253](https://github.com/WayfarerLabs/agention/commit/72682533419d7585bc5adfe450b3a3dfc20cf285))
* **server:** skip a device's folded groups in the threads above and below ([a28f614](https://github.com/WayfarerLabs/agention/commit/a28f614bc6c4ab2f87a90fda0aed47df07251f22))
* **server:** snooze a thread until a time ([61786f5](https://github.com/WayfarerLabs/agention/commit/61786f5c72609fd3e5fdbe0c7ebc5c985bc05616))
* **web:** attach files dropped on a thread or the new-thread sheet ([ee78783](https://github.com/WayfarerLabs/agention/commit/ee78783de25f4476b11831ce12e25df416830a66))
* **web:** edit the audit log's retention and show sink setup in Settings, and warn before removal ([b40fe82](https://github.com/WayfarerLabs/agention/commit/b40fe82b08d611aff02ae4c1a2b5223d0eaf66cb))
* **web:** export a thread as Markdown, its attachments as a ZIP, or print it ([06fe54c](https://github.com/WayfarerLabs/agention/commit/06fe54c24ac344dfe4b998c62ab28b8a312cf6f9))
* **web:** lay the audit log out as a table, and say where older events are ([e044138](https://github.com/WayfarerLabs/agention/commit/e044138ee11bd619757532afc28f191a2661de3d))
* **web:** one choice of where to go when you finish a thread ([e4e5a2d](https://github.com/WayfarerLabs/agention/commit/e4e5a2dda71655095640329b7ff0de13f4194918))
* **web:** order a thread's pushes by its wake count, then its message ([67fc751](https://github.com/WayfarerLabs/agention/commit/67fc7518e4d7c77eaddee682fb86f4f0bd15940b))
* **web:** select the whole list from the header checkbox ([6f5c4e8](https://github.com/WayfarerLabs/agention/commit/6f5c4e8e0c144b7f596b197195062e53d19bd038))
* **web:** send a new thread with Ctrl+Enter ([5909dfc](https://github.com/WayfarerLabs/agention/commit/5909dfc15a5d9e5f2eaf66eb2e98b1e9f26ceede))
* **web:** show an audit sink its destination paused, and what to correct ([bc0cf83](https://github.com/WayfarerLabs/agention/commit/bc0cf83921d7daf3d8e3e9cd3dccc1bb9fbfbfaa))
* **web:** show the server's version at the foot of Settings' navigation ([0dcae67](https://github.com/WayfarerLabs/agention/commit/0dcae671f6209c543f0d55c42edf0cee8e150cac))
* **web:** snooze a thread from its page, and list snoozed threads ([d719b34](https://github.com/WayfarerLabs/agention/commit/d719b349b6468003eab61a1fb527d81b2667c95f))


### Bug Fixes

* count a shorter audit retention's removals when the first of them goes ([f6354bb](https://github.com/WayfarerLabs/agention/commit/f6354bbb3e5b48c24fcbf8fd27be464a02e1ca51))
* hold the retention question while its save is in flight, and wait anew after a window changes ([dbbe096](https://github.com/WayfarerLabs/agention/commit/dbbe09669065155e54a9a6731a8b7dd91fc49097))
* return focus to Save after a confirmed retention save ([1c0e876](https://github.com/WayfarerLabs/agention/commit/1c0e876a8ce4ee52cdd9333731647b276202396d))
* **server:** reject nested readTransaction early and polish query helpers ([27d6b14](https://github.com/WayfarerLabs/agention/commit/27d6b14f8273a13d997566ea3ce9d13f714dcba2))
* **server:** say one audit event behind in the singular ([c59d5ab](https://github.com/WayfarerLabs/agention/commit/c59d5abb06ea7839e685491c9245614094b14a95))
* settle the retention question's lifecycle and let Escape leave its field ([2fe2eca](https://github.com/WayfarerLabs/agention/commit/2fe2eca0101cbac78f02434c4b7b540d431280c9))
* start the audit warning's wait afresh when a sink's cursor opens or goes ([cb3a5b7](https://github.com/WayfarerLabs/agention/commit/cb3a5b76cc60a5f2b8152c73c84e4d60def35bc6))
* **web:** center a session's marks on its heading's line ([eb9c64d](https://github.com/WayfarerLabs/agention/commit/eb9c64d63ccc40b20a78e76633ec329c930be430))
* **web:** focus an open question's confirming button after signing in again ([7e95647](https://github.com/WayfarerLabs/agention/commit/7e95647c181be6216f644f57255e124397716f51))
* **web:** focus voice's open Turn off question after signing in again ([02ce062](https://github.com/WayfarerLabs/agention/commit/02ce0623308b8b6321fa833b64284136d6a3ecbb))
* **web:** head every session of a grouped list and page each on its own ([75f5442](https://github.com/WayfarerLabs/agention/commit/75f544239830121a10fec6a90b5cd5cdd82a7632))
* **web:** keep a numbered list's numbers inside its message ([b014072](https://github.com/WayfarerLabs/agention/commit/b014072d72ad9e35e1a938ac3a0fc5f2bf0611fb))
* **web:** keep the list's place on coming back from a thread on a phone ([1620f5e](https://github.com/WayfarerLabs/agention/commit/1620f5ecf78a00a5daf747a7bbde9b5e4bf83308))
* **web:** keep the thread list a new or notified thread returns to ([973bd51](https://github.com/WayfarerLabs/agention/commit/973bd518b5e0dc960b70480a1318dfdeb46328cb))
* **web:** keep the thread list's place as its sessions and threads reorder ([aa7d62e](https://github.com/WayfarerLabs/agention/commit/aa7d62e648471462cf05e3e298b0fad102a6e974))
* **web:** leave the kept draft's notice out of what the thread page reads ([a80f038](https://github.com/WayfarerLabs/agention/commit/a80f0387ff8196fcd3a37e7512ae0f4664c5580c))
* **web:** preserve focus on new-thread draft discard and clear banner focus ring ([8e68b2b](https://github.com/WayfarerLabs/agention/commit/8e68b2b0cc449dc66b4bb504f1c2dcd470c84a77))
* **web:** read nothing on a thread page while a modal dialog lies over it ([a7fdbad](https://github.com/WayfarerLabs/agention/commit/a7fdbad31e423829e445bbcca13466232895b404))


### Performance Improvements

* **server:** narrow a thread list before building and ranking its threads ([0ef6c02](https://github.com/WayfarerLabs/agention/commit/0ef6c029d93ed92fbae016b844579b77529864e3)), closes [#320](https://github.com/WayfarerLabs/agention/issues/320)

## [0.10.0](https://github.com/WayfarerLabs/agention/compare/v0.9.1...v0.10.0) (2026-12-07)


### Features

* **api:** read one session and find sessions by name ([527bbcd](https://github.com/WayfarerLabs/agention/commit/527bbcd3bca2b003df394f17750d3ea2c7c6a46e))
* **api:** read the audit log in general API version 11 ([e17d40e](https://github.com/WayfarerLabs/agention/commit/e17d40e2b4bb765af23235013e9975d1482d6aa4))
* **bridge:** let an agent test that messages reach it with message_test ([118ce95](https://github.com/WayfarerLabs/agention/commit/118ce95b0a8114c2e1ffd7c0654e4b5fe3c90822))
* **plugins:** generate an Antigravity plugin, and document Grok Build ([820b23b](https://github.com/WayfarerLabs/agention/commit/820b23bda3d8e53a2125688d82b86cf5fce3f59b))
* **server:** close notifications on the operator's other devices ([ebc20fb](https://github.com/WayfarerLabs/agention/commit/ebc20fb972ddcffafe1c5fe3e9c2792d34fe4c22))
* **server:** deliver test messages a session schedules to itself, hidden from the operator ([d5ed707](https://github.com/WayfarerLabs/agention/commit/d5ed707ee4fc7811f979578c365a857bc31f60f0))
* **server:** find each notification's end, and stop notifying on a settling message ([7669078](https://github.com/WayfarerLabs/agention/commit/76690784a400624df80833cb813f8a47d412d30e))
* **server:** read the audit log through the general API ([888ac3a](https://github.com/WayfarerLabs/agention/commit/888ac3aa049fd65c66986f577de1284093b52866))
* session problems, with a warning mark rolled up to agents and groups ([45ea744](https://github.com/WayfarerLabs/agention/commit/45ea7449df9d2b24c618ff3b3329ec630610f404))
* **web:** close a thread's notifications on a close push ([66d9fe2](https://github.com/WayfarerLabs/agention/commit/66d9fe24e87ab322bac210cc1d3a39d28771d916))
* **web:** drop the Sessions tab's Credentials and past requests ([5bf3124](https://github.com/WayfarerLabs/agention/commit/5bf31248d74ac4abf4a53e0549dbd9cdedf03b10))
* **web:** find any agent or session from the Sessions tab, and open one past the list ([c60d802](https://github.com/WayfarerLabs/agention/commit/c60d8029ef28571a1de5f4494150fe26a12f941b))
* **web:** fold and unfold whole lists, and move through their headers by key ([481cb68](https://github.com/WayfarerLabs/agention/commit/481cb68b75be8e9e2c595a55db4a0537688e097d))
* **web:** keep a list's folds as a default and the headers apart from it ([28cff9d](https://github.com/WayfarerLabs/agention/commit/28cff9de53c3fcd045bda4b59f85fdfd38512142))
* **web:** keep the banner at the top of the screen as the page scrolls ([01ad94b](https://github.com/WayfarerLabs/agention/commit/01ad94bed27181b97a1c594aa6e634559fe73644))
* **web:** let the operator resize the list beside what is open ([3c1fd9e](https://github.com/WayfarerLabs/agention/commit/3c1fd9e574c6b98f9a2fa4cd5202a2b1b2099bfa)), closes [#250](https://github.com/WayfarerLabs/agention/issues/250)
* **web:** say a closed new-thread sheet's draft is kept, with Discard draft ([82356e8](https://github.com/WayfarerLabs/agention/commit/82356e81eb9760fbccbbe1e4b00e40fb9de2eadb))
* **web:** show the audit log and each API key's recent activity in Settings ([f255054](https://github.com/WayfarerLabs/agention/commit/f2550540b2a038e1ac55239b25fa81326a186389))


### Bug Fixes

* **bridge:** tighten stream teardown, response bounds, timer unref, and schema traversal ([e42db9c](https://github.com/WayfarerLabs/agention/commit/e42db9ca193a8e5d6d0cb8533e427e870919b2de))
* **bridge:** walk ZodPipe in unknownField and document upload handle ownership ([f41bcbd](https://github.com/WayfarerLabs/agention/commit/f41bcbd9bcab140f782c577caea504bcf38788d9))
* **deps:** take DOMPurify 3.5.0 for GHSA-hrxw-jjj6-2g2j ([bcd7fc2](https://github.com/WayfarerLabs/agention/commit/bcd7fc26f5264ee118c7bea8bdec14dfb7c4b930))
* **push:** harden service-worker IndexedDB record and close-elsewhere edge cases ([f889a39](https://github.com/WayfarerLabs/agention/commit/f889a39ce0b6219cbfe046d76680b48f031e7513))
* **push:** preserve later operator intent in refresh/stop and keep notified_seq clears in notified.ts ([7697487](https://github.com/WayfarerLabs/agention/commit/76974873c07e09fc7700d89c5d2f8edc15fcfb7e))
* **server:** erase push subscription secrets on removal and wrap notification helpers in transactions ([7f6b62d](https://github.com/WayfarerLabs/agention/commit/7f6b62dffe0d7ff07c2b85b36d267895e4debc62))
* **server:** fix write check ordering, audit lookup guards, and upload/push/sink edge cases ([829872d](https://github.com/WayfarerLabs/agention/commit/829872d18d959d9b5a8ecdc618867741d356c721))
* **server:** keep an upload a live draft of the writer's still names ([3b4524f](https://github.com/WayfarerLabs/agention/commit/3b4524f8e51b5825f5d6dcd873bf5c5c619856aa))
* **server:** reject symlinks in audit file sink path identity check ([733e961](https://github.com/WayfarerLabs/agention/commit/733e961be9b8c0c32f04085c9ea9611e2f8fd2b6))
* **web:** discard a new thread's draft at once ([8f18efa](https://github.com/WayfarerLabs/agention/commit/8f18efa83ababfd282df6d31fa5f0c7b712e5253))
* **web:** fit Fold all and Unfold all to the head's row, and make the count the header checkbox ([ea18db2](https://github.com/WayfarerLabs/agention/commit/ea18db21d482b5a254d3480139404bb510340810))
* **web:** head the filter's sessions Current filter ([883cbbd](https://github.com/WayfarerLabs/agention/commit/883cbbde4c79456b851bb1d517291bef75a6c1a5))
* **web:** hide the Sessions tab's list heading ([0360d4b](https://github.com/WayfarerLabs/agention/commit/0360d4bffeabf764c759e9445659c13e24d2ee70))
* **web:** hold the new-thread sheet open while dictation is under way ([8eadb51](https://github.com/WayfarerLabs/agention/commit/8eadb51ff2c5541b95fd8dea59e304f550489df4))
* **web:** keep a recording's sheet open through a second back gesture ([b9ba26d](https://github.com/WayfarerLabs/agention/commit/b9ba26d5d315acbaacf3cafa91cf59168a278b1c)), closes [#288](https://github.com/WayfarerLabs/agention/issues/288)
* **web:** keep New thread's session current while writing, and own up to sessions left out ([2468108](https://github.com/WayfarerLabs/agention/commit/2468108ec6e434701f91c25d9144b9dcbbe114b9))
* **web:** leave every field where text is composed with Escape ([5b51bed](https://github.com/WayfarerLabs/agention/commit/5b51bedc8f2671ff3620fb84e653e177b59682bc))
* **web:** make the header checkbox unavailable while every thread is under a folded header ([b5ffb81](https://github.com/WayfarerLabs/agention/commit/b5ffb815bae90b68d15cc81bcbe3301bbfd8f66c)), closes [#301](https://github.com/WayfarerLabs/agention/issues/301)
* **web:** move focus as the selection banner's button goes ([618533b](https://github.com/WayfarerLabs/agention/commit/618533be24ce60d143172e317a9c105e9290315a)), closes [#304](https://github.com/WayfarerLabs/agention/issues/304)
* **web:** name the waiting words' buttons Ask, Message, and Discard ([66bcbba](https://github.com/WayfarerLabs/agention/commit/66bcbba73c565d4ab785c94d3aa0af23726db673))
* **web:** offer no way back to the threads shown while none is ([bd8582e](https://github.com/WayfarerLabs/agention/commit/bd8582ef403c9c80908498e7b5fdb334d1f7e963)), closes [#302](https://github.com/WayfarerLabs/agention/issues/302)
* **web:** offer Sign in again right under each control it holds back ([2879079](https://github.com/WayfarerLabs/agention/commit/2879079435c22de43809e0679de69ab97fafc013)), closes [#284](https://github.com/WayfarerLabs/agention/issues/284)
* **web:** remove a draft's dropped files though its page goes before the answer ([bc1078b](https://github.com/WayfarerLabs/agention/commit/bc1078b467c5c774b4d88d3f0fc83847ebdb1fdf))
* **web:** remove an upload taken out of a draft though its page goes before the save ([6cf37f7](https://github.com/WayfarerLabs/agention/commit/6cf37f77c937af4e647bfcf2ce20156e1e5574ba))
* **web:** reset PickList browsed state after keydown turn and scope tab memory to signed-in state ([915232c](https://github.com/WayfarerLabs/agention/commit/915232cce135ef8cb7764988f39be0e6a0bdd775))
* **web:** resolve draft discard, send-guard, hold, and lifecycle bugs ([7cd9be1](https://github.com/WayfarerLabs/agention/commit/7cd9be1fca9c7b61d52f665bf6fb6959d805599b))
* **web:** return focus to a list from its head ([5c9a9ae](https://github.com/WayfarerLabs/agention/commit/5c9a9ae93ea9d5836ee55bc3b5cc1b3a9944ab94))
* **web:** return the Threads and Sessions tabs to where they were left ([aa281b8](https://github.com/WayfarerLabs/agention/commit/aa281b8a3f469ebfb8e0667cf9c2b496f4988c2c))
* **web:** say a session's state is not known once the list leaves it out ([eb515a5](https://github.com/WayfarerLabs/agention/commit/eb515a53eaa32586d88a4c2ce62e764e41830f40))
* **web:** show Filters' count as a plain number, not a badge ([d0950fe](https://github.com/WayfarerLabs/agention/commit/d0950fe27ada13d895dcbca2a79dd8b9f2f1ea30))

## [0.9.1](https://github.com/WayfarerLabs/agention/compare/v0.9.0...v0.9.1) (2026-12-02)


### Bug Fixes

* **server:** erase a removed voice key from the database's files ([14ac65a](https://github.com/WayfarerLabs/agention/commit/14ac65a655ce2bb5ce889955a74a013f60c20e18)), closes [#226](https://github.com/WayfarerLabs/agention/issues/226)
* **web:** count only messages still unread in the jump to unread ([7e649d2](https://github.com/WayfarerLabs/agention/commit/7e649d2f8f150c627794c622fc091215b875e8dc)), closes [#236](https://github.com/WayfarerLabs/agention/issues/236)
* **web:** keep a picker's checks clear of its list's edges ([f4c43ef](https://github.com/WayfarerLabs/agention/commit/f4c43ef05ba9e8c2281ed32cb29d2e3e33401c40))
* **web:** read a thread's span at one moment ([e9cbac1](https://github.com/WayfarerLabs/agention/commit/e9cbac10f99042398507aaaebe608d2fa82aca8e)), closes [#246](https://github.com/WayfarerLabs/agention/issues/246)

## [0.9.0](https://github.com/WayfarerLabs/agention/compare/v0.8.0...v0.9.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* **server:** the agent API, which every bridge released before this one calls, is no longer served. A session on such a plugin is refused on its first call; update the Agention plugin on every agent host to this release and restart the session, resuming it to keep its conversation.
* **server:** the operator API is no longer served: /api/operator/ and every path under it answer unsupported_version. A program moves to /api/ and sends Agention-API: 10 on every request. Among the changes for it: a thread is named by its id, one number across every session, and a pointer to one by thread_id; OpenAPI operationIds change prefix from operator to api, such as apiListThreads; getThread, markRead, markUnread and bulkRead answer a thread's participants in place of cursors, and every message also answers method and authority; and a start or a message from the operator carrying asks, a topic or a status is refused rather than dropped. The general API guide's table, in docs/operator-api.md, maps every change from operator API version 2; a program written for version 1, the last released, also needs the new names for threads.
* threads are numbered across the system, so their numbers change; an old web UI address still opens its thread. Reload any web UI page left open across the upgrade.

### Features

* **agent-plugin:** take an author's method as the skill's rule says ([507b9f2](https://github.com/WayfarerLabs/agention/commit/507b9f205379ef376d70be4a3ae3b12e18292f3c))
* answer a thread's participants and a message's method and authority ([db63088](https://github.com/WayfarerLabs/agention/commit/db63088e028764d7440809789611b779e9df3b98))
* **api:** count each session's Settled threads ([ce50c70](https://github.com/WayfarerLabs/agention/commit/ce50c70f4e7b96a6680699f57fdfbbfb4e175d86))
* **bridge:** ask for an update when the server's general API is newer ([6c3829f](https://github.com/WayfarerLabs/agention/commit/6c3829fc464ca001dda2b41d8e756ee33cc5598f))
* **bridge:** call the general API ([868a034](https://github.com/WayfarerLabs/agention/commit/868a034c648b67024552b4fae7772074f757d96f))
* hold threads still while writing, and read what was seen ([a2e7ec8](https://github.com/WayfarerLabs/agention/commit/a2e7ec852cc1a62a829cfac60cb194daad29dd25))
* keep the operator's drafts on the server ([1e75619](https://github.com/WayfarerLabs/agention/commit/1e75619d03957c3d18455daf191c4f482bec16b1))
* name pull requests and branches from the composer and the New Thread sheet ([4304122](https://github.com/WayfarerLabs/agention/commit/4304122672d0227a4f661b6ce0086a672ae0347c))
* number threads across the system ([edd45d1](https://github.com/WayfarerLabs/agention/commit/edd45d1cfb9d95c9a1c6a88e78128f5f36d440e1))
* **server:** bound refused-version recording by a per-key budget ([a4b6308](https://github.com/WayfarerLabs/agention/commit/a4b63088f6b36a6a355a9135e4958f24b08f2984))
* **server:** count what waits on the operator for API keys ([aeb862a](https://github.com/WayfarerLabs/agention/commit/aeb862a58b35284dade32a1fd61f658809e9f2ca))
* **server:** mark a session whose bridge is behind the server ([bc19d57](https://github.com/WayfarerLabs/agention/commit/bc19d57e9c204aeef9aa831e7e196741b27248bc))
* **server:** serve key and passkey management, Settings, transcription and notifications as operations ([cd0e0a8](https://github.com/WayfarerLabs/agention/commit/cd0e0a8ce07e3ddf19fa59e71116ac6a1d811ccb))
* **server:** serve the general API at /api/ in place of the operator API ([25de61e](https://github.com/WayfarerLabs/agention/commit/25de61eea4e7cb4773c74d26b46e3d0521c0a06b))
* **server:** serve the web-only features as operations of the general API ([42dc729](https://github.com/WayfarerLabs/agention/commit/42dc72945783bd656ed1d95e8ee30f57a7cb70c7))
* **server:** stop serving the agent API ([54a01ab](https://github.com/WayfarerLabs/agention/commit/54a01abfcb79789049fbb334da35b29866c1e78d))
* show each session's bridge version against the server's ([dc37c34](https://github.com/WayfarerLabs/agention/commit/dc37c347b097387e8ec96bcead97ab6d98406deb))
* tell a bridge the server refuses for its version from one behind ([18e4fb7](https://github.com/WayfarerLabs/agention/commit/18e4fb78469f65fda34b66edca50f0ac6add3f50))
* **web:** flag Settled threads in the list and count them on a session ([c247dd8](https://github.com/WayfarerLabs/agention/commit/c247dd855deb585ec45b6f364853adfdc5f52d9e))
* **web:** put the thread total just above the first thread ([411737a](https://github.com/WayfarerLabs/agention/commit/411737a27b57c4dffbd04b584866198f012dddd1)), closes [#232](https://github.com/WayfarerLabs/agention/issues/232)
* **web:** say how many threads the list's filters keep ([ce48a64](https://github.com/WayfarerLabs/agention/commit/ce48a6445498e51d430f870cdf5257e1a99b00e7)), closes [#232](https://github.com/WayfarerLabs/agention/issues/232)
* **web:** send from an ask's answer with Ctrl+Enter, and retire Enter sends ([e6ec7c0](https://github.com/WayfarerLabs/agention/commit/e6ec7c0e80c4814536198e6203da2d67e25b55f3))
* **web:** warn on a session whose bridge is behind the server ([7896d8f](https://github.com/WayfarerLabs/agention/commit/7896d8f952191cc25fe522c31640dc2b0d14884b))


### Bug Fixes

* **api:** keep the general API at version 10, its new fields in place ([2eaa9e3](https://github.com/WayfarerLabs/agention/commit/2eaa9e3c054e11e276d63f24a44d8ef68e48b843))
* **deps:** take cross-spawn 7.1.1 for GHSA-ghv9-86vm-4v8m ([2666a03](https://github.com/WayfarerLabs/agention/commit/2666a03b67528eb69681912d656ebec6faac96ac))
* **server:** clear a refused call's stamp on a served call, and describe a stopped session's mark ([10f34d3](https://github.com/WayfarerLabs/agention/commit/10f34d3f34b9841ea3fa6755ff1b42ad7e1f77c4))
* **server:** count a refused call after a stop even within the minute ([d882848](https://github.com/WayfarerLabs/agention/commit/d882848d2f4ccce7daccbc075a60b8562870d2fa))
* **server:** mark a stopped session once its refused bridge calls again ([aca9153](https://github.com/WayfarerLabs/agention/commit/aca9153ae11f20e4bfc04bde0cc9aa028321c884))
* **server:** order a refusal against a stop by the status log, not the clock ([eace93c](https://github.com/WayfarerLabs/agention/commit/eace93cc80cd884a12c38e5cac6b573be2052ff7))
* **web:** give a session page's title room beside a long name on a phone ([e986e5b](https://github.com/WayfarerLabs/agention/commit/e986e5b768bc9aea5bd33784ace56ecf0d640f90))
* **web:** take the first press beside a resting bar ([a0469f1](https://github.com/WayfarerLabs/agention/commit/a0469f175408f832a8657ebace7ed54a7c36fa4f))


### Performance Improvements

* **server:** index each session's approved registrations ([4866c42](https://github.com/WayfarerLabs/agention/commit/4866c42cb050ce80e720b23364de20465c2654dc))

## [0.8.0](https://github.com/WayfarerLabs/agention/compare/v0.7.0...v0.8.0) (2026-11-28)


### ⚠ BREAKING CHANGES

* On operator API v1, the thread list's `priority` filter, on listing threads, its counts, a thread's neighbors, and actions on matching threads, takes a list of priorities, each matched exactly, instead of one meaning that priority or higher; a single value reads as a list of one, so `priority=high` now keeps only high asks, and `priority=urgent&priority=high` keeps what it kept before. Web UI addresses change meaning likewise: a bookmarked or shared `/?priority=normal` now keeps normal asks only.

### Features

* **bridge:** name the session from AGENTION_AGENT and AGENTION_SESSION ([125aa37](https://github.com/WayfarerLabs/agention/commit/125aa37ba6144a9bff56bc4886babda740a2ce26))
* let the thread list's priority filter take any set of priorities ([7497a7a](https://github.com/WayfarerLabs/agention/commit/7497a7a5dd6df2f25c7f6ef8bf038f246774f70a))
* **server:** deliver the audit log to standard output and files ([f791650](https://github.com/WayfarerLabs/agention/commit/f7916504566970009f69e19d01487b98b790aa75))
* **server:** keep the operator's saved views ([b798eed](https://github.com/WayfarerLabs/agention/commit/b798eed57a7be7802c7c61f66509a52b44481376))
* **server:** record every write in the audit log ([6867fe7](https://github.com/WayfarerLabs/agention/commit/6867fe7cf519a5e779a833a5185d5bc9cdc7af29))
* **server:** send Web Push to the operator's devices when a saved view notifies ([e36378b](https://github.com/WayfarerLabs/agention/commit/e36378bc931e8296f0be29853210b4ad2b4e46b0))
* **server:** settle a thread with a message ([c0a8809](https://github.com/WayfarerLabs/agention/commit/c0a88091cd9f4f01bae2439a6b7ab8a7cfeb8630))
* **web:** a copy button on every code block ([606f76c](https://github.com/WayfarerLabs/agention/commit/606f76cf1d9ea3d9246206fcddcba61a5bfccd37))
* **web:** link to a session's own page from the places that name it ([3e7b287](https://github.com/WayfarerLabs/agention/commit/3e7b287a41e3acf9faf36e160c080ddad5f8fa8a)), closes [#178](https://github.com/WayfarerLabs/agention/issues/178)
* **web:** make the web UI installable as an app ([f40cdb6](https://github.com/WayfarerLabs/agention/commit/f40cdb6b0bf3d65491a3f40e89ffc2967c2728f0))
* **web:** open saved views from the thread list's head, g v and Settings ([c254240](https://github.com/WayfarerLabs/agention/commit/c254240dbd2d7b32e2625dd416c4b0daaea71e4f))
* **web:** settle threads and filter by them ([9b9c1fa](https://github.com/WayfarerLabs/agention/commit/9b9c1fa7bf37191a43d0cedfe9017f0021705683))
* **web:** show the Sessions view's rows and a session side by side ([d787082](https://github.com/WayfarerLabs/agention/commit/d787082e848be128e1d71445f38690efb91336e9)), closes [#161](https://github.com/WayfarerLabs/agention/issues/161) [#183](https://github.com/WayfarerLabs/agention/issues/183)
* **web:** turn notifications on per device and open their threads ([e20f48d](https://github.com/WayfarerLabs/agention/commit/e20f48df4280a2bf4b47c831eedd04a24341f43e))


### Bug Fixes

* **api:** refuse thread number 0, which no thread has ([584ef8f](https://github.com/WayfarerLabs/agention/commit/584ef8f1e9aa1ba311db1ad6152d65f72f2f3acc))
* **bridge:** make no request for a call already cancelled ([c354eaf](https://github.com/WayfarerLabs/agention/commit/c354eaf6c2f5d34de03a688b88982e1be54f1c6b)), closes [#182](https://github.com/WayfarerLabs/agention/issues/182)
* say once, and without a wrong plural, how long to wait when refused ([4827cad](https://github.com/WayfarerLabs/agention/commit/4827cadc7c9d05763913246aee364b15f12f05a6))
* say what each API key scope grants in Settings and the API reference ([0fc3252](https://github.com/WayfarerLabs/agention/commit/0fc3252fab8164260d83345ee03666287b5d6fb9)), closes [#195](https://github.com/WayfarerLabs/agention/issues/195)
* **server:** compress the web UI's files as built and cache them for good ([f5d5756](https://github.com/WayfarerLabs/agention/commit/f5d5756d7e2899895a5e145dae8fdb2a671403e7))
* **web:** grant a new session under its name as it now stands ([08981e3](https://github.com/WayfarerLabs/agention/commit/08981e3796316305c577d4ca05c7797b472d5933))
* **web:** keep a focused row clear of the group header stuck above it ([6472fa1](https://github.com/WayfarerLabs/agention/commit/6472fa109131e5a065cecf204d3960e1c46440a0)), closes [#176](https://github.com/WayfarerLabs/agention/issues/176)
* **web:** keep Zod from probing for eval under the content security policy ([7fc9073](https://github.com/WayfarerLabs/agention/commit/7fc9073cee36400e60eec5d80e5810133ed00298))
* **web:** match a saved view's pull requests and branches by their keys ([3ac8892](https://github.com/WayfarerLabs/agention/commit/3ac889214a9f9b187d085aeae1fbb5a93e10a57e))
* **web:** open only the focused row with the thread list's o ([a99d197](https://github.com/WayfarerLabs/agention/commit/a99d197fb5b6b163d76bf3765fbe06ac1f4ea824)), closes [#177](https://github.com/WayfarerLabs/agention/issues/177)
* **web:** put shortcuts in place in the commit that shows a page ([8ffffaf](https://github.com/WayfarerLabs/agention/commit/8ffffafa040646fb800df6db72c2400705aa13a6)), closes [#203](https://github.com/WayfarerLabs/agention/issues/203)
* **web:** ring the whole thread row when its link has keyboard focus ([e0ae921](https://github.com/WayfarerLabs/agention/commit/e0ae92108c7617462211aeddc90d3ff66a4d941d)), closes [#174](https://github.com/WayfarerLabs/agention/issues/174)
* **web:** show only name refusals by the approval's name fields ([c286187](https://github.com/WayfarerLabs/agention/commit/c286187bf681407e7355b66dadeae90be7060007))

## [0.7.0](https://github.com/WayfarerLabs/agention/compare/v0.6.0...v0.7.0) (2026-11-25)


### ⚠ BREAKING CHANGES

* **server:** On the agent API and operator API v1, a thread's `files` totals and its file list (`GET /threads/:thread/files`) cover only the files its live messages carry: a file that only a replaced message carries no longer counts or lists, though the replaced message still reads back with it, and a kept file lists with the replacement that carries it rather than the message that first brought it.
* **server:** On operator API v1, group=session and group=session_group no longer split sessions by topic or carry topics in their roll-ups; group=topic gives what group=session gave before.

### Features

* **api:** carry files on the operator's start of a thread ([9d78584](https://github.com/WayfarerLabs/agention/commit/9d78584de631373c294e1b1a968f4d2b04b12a0f))
* **bridge:** report a status beside thread_create and message_send ([4b38320](https://github.com/WayfarerLabs/agention/commit/4b38320b54739fc87366047bcce43300ec1f2feb))
* filter the thread list by pull request and branch, and show them on rows ([4549858](https://github.com/WayfarerLabs/agention/commit/45498584286f672f791a189ece6ee315d72114cd))
* name pull requests and branches on messages, rolled up for the thread ([a401c58](https://github.com/WayfarerLabs/agention/commit/a401c581e92fa3640188e282b12e3542e5286404)), closes [#146](https://github.com/WayfarerLabs/agention/issues/146)
* select threads in the list and act on them together ([0f4d5c2](https://github.com/WayfarerLabs/agention/commit/0f4d5c29c85957c297dde42182bd7eeb4156605e))
* **server:** color and order groups, keep tags as rows, and group a session on approval ([b228786](https://github.com/WayfarerLabs/agention/commit/b228786b7117d962753ace7564fe97466da4d1ae))
* **server:** group the thread list by session alone, and add a topic grouping ([fd0693a](https://github.com/WayfarerLabs/agention/commit/fd0693a5785b8434b9f183f92708570b5099e8b9)), closes [#134](https://github.com/WayfarerLabs/agention/issues/134)
* **server:** mark an idle session working when it writes, and take a status beside a write ([dcb8850](https://github.com/WayfarerLabs/agention/commit/dcb88503ba56a8d458afe0fc9ad99196f9c33ebe))
* **server:** name the operator API guide in the API documentation ([ef2076f](https://github.com/WayfarerLabs/agention/commit/ef2076fb9f54187fa83644f943a3e332ed72a787))
* **voice:** call the voice prompt Additional context, and drop a prompt Whisper only echoes ([0eb2770](https://github.com/WayfarerLabs/agention/commit/0eb2770646c4cb31f5de46a230557ebf1f530941))
* **web:** add a search box atop the thread list ([b90d14d](https://github.com/WayfarerLabs/agention/commit/b90d14d6023f67e6e908e51b6c52171f79022365))
* **web:** add keyboard shortcuts, listed by ?, with an off switch in Settings ([ad3e526](https://github.com/WayfarerLabs/agention/commit/ad3e5264dec0aa59129d678de9caba06d7b81ef2))
* **web:** attach and dictate wherever a message is written ([2662f82](https://github.com/WayfarerLabs/agention/commit/2662f822ff3412c2c151d4dabd6065745f9a5130))
* **web:** choose where a send goes from an icon, and archive with a toggle beside it ([2f91ff5](https://github.com/WayfarerLabs/agention/commit/2f91ff57c67ce8f8a90e9154f2d01393a73d5a71))
* **web:** copy a message's Markdown from its head ([dcbac06](https://github.com/WayfarerLabs/agention/commit/dcbac06cc7fc26c7680e4fa986afe5cf0e123a94)), closes [#124](https://github.com/WayfarerLabs/agention/issues/124)
* **web:** divide a thread's archived messages from the later ones ([c69a6b1](https://github.com/WayfarerLabs/agention/commit/c69a6b1fe092f9b26be1f7080772b3839571066b))
* **web:** draw the icons from Material Symbols, a little heavier ([0175108](https://github.com/WayfarerLabs/agention/commit/017510864f05e7bb4b0aea5733fba705f8b5e119))
* **web:** fill a desktop's width and tighten spacing with a mouse ([5140810](https://github.com/WayfarerLabs/agention/commit/5140810fe77196a31061625525c8be195caf88b7))
* **web:** group and sort the sessions view, moving groups in their manual order ([ec72f7b](https://github.com/WayfarerLabs/agention/commit/ec72f7b79553a720b2a6238dd36594f2ca70f40b))
* **web:** keep each thread's draft in the browser ([76943db](https://github.com/WayfarerLabs/agention/commit/76943dbe44f383599fbb8bc760bfa9b73a499f59)), closes [#66](https://github.com/WayfarerLabs/agention/issues/66)
* **web:** keep the list's bulk actions in a bar at its foot ([d06821f](https://github.com/WayfarerLabs/agention/commit/d06821f269af20da257c8e17c2437da0f32c27c2))
* **web:** keys to mark threads read or unread and to open the list's head ([25a9cc9](https://github.com/WayfarerLabs/agention/commit/25a9cc9af011183996e5d1eddd2bd0e53f1fb07c))
* **web:** lead the list's head with one row of icons ([6d5e256](https://github.com/WayfarerLabs/agention/commit/6d5e256d59730f5d41c1580a5ccc70447521eaca))
* **web:** let Enter send, with Shift+Enter for a new line ([ea55be9](https://github.com/WayfarerLabs/agention/commit/ea55be9a8691a44232f564d119d6c8c7a80abc0c))
* **web:** link header chips to their threads' filters ([9610e49](https://github.com/WayfarerLabs/agention/commit/9610e49160799f1df18f243b8a31a8c2d0ef1c53))
* **web:** move to the thread above or below, and choose where archiving takes you ([156346c](https://github.com/WayfarerLabs/agention/commit/156346c913ef37277ad99f677c86d2e443154293))
* **web:** pick groups and tags in a labels picker, color them, and order groups in Settings ([4203dad](https://github.com/WayfarerLabs/agention/commit/4203dade15036d93ab81e0e86732087c40cfbbc5))
* **web:** put the list's and the thread's actions in bars at their feet ([fd9c248](https://github.com/WayfarerLabs/agention/commit/fd9c248eac51d0028ef153b7612873c7b7d46980))
* **web:** show the thread list and the open thread side by side at a desktop's width ([2709fd7](https://github.com/WayfarerLabs/agention/commit/2709fd7c36aa4282eb9246276e3375ffa3c41fe1))
* write notes beside any answer on an ask's card ([1f4ed67](https://github.com/WayfarerLabs/agention/commit/1f4ed672de5b9442b2ae5f43ced44ff1efd00814))


### Bug Fixes

* **server:** bound the operator's waits across sessions one credential holds ([b4e2c84](https://github.com/WayfarerLabs/agention/commit/b4e2c847ca867d5af5c3aaea5f2a1975cfc11725))
* **server:** log a file read cut short and drop its connection ([f40f527](https://github.com/WayfarerLabs/agention/commit/f40f527f115c2f7ebdd8f5f15af0fcad5eba8f0d)), closes [#52](https://github.com/WayfarerLabs/agention/issues/52)
* **server:** refuse a local-use NAT64 address as a transcription base URL ([0f04db0](https://github.com/WayfarerLabs/agention/commit/0f04db030f9576359248de6b545c4fd1756e1a26))
* **server:** roll a thread's files up from its live messages only ([92e7412](https://github.com/WayfarerLabs/agention/commit/92e7412b1631527f970577c309bfbca730ad3ab4)), closes [#141](https://github.com/WayfarerLabs/agention/issues/141)
* **web:** ask nothing that needs the session once ending it starts ([1336a63](https://github.com/WayfarerLabs/agention/commit/1336a638c08151a40cfc479d61821bbfca0db20b)), closes [#92](https://github.com/WayfarerLabs/agention/issues/92)
* **web:** count a draft left in the composer from the message a write lands as ([ba819cf](https://github.com/WayfarerLabs/agention/commit/ba819cfc0d304c8058937d912403d80bacd278c4)), closes [#56](https://github.com/WayfarerLabs/agention/issues/56)
* **web:** drop a pending search when the list's view is replaced ([c988484](https://github.com/WayfarerLabs/agention/commit/c98848468e49a232e0e3c061106a26c0ba1b61a0)), closes [#159](https://github.com/WayfarerLabs/agention/issues/159)
* **web:** judge a change of answers by what the page learned while its asks loaded ([d93dfa2](https://github.com/WayfarerLabs/agention/commit/d93dfa2d183111d85ad0a343688bb736bf1e0f8b)), closes [#75](https://github.com/WayfarerLabs/agention/issues/75)
* **web:** judge a stale write by what is staged when its answer comes ([2eb0755](https://github.com/WayfarerLabs/agention/commit/2eb075529267843b06c1a5614cd85a586d60d4ef)), closes [#57](https://github.com/WayfarerLabs/agention/issues/57)
* **web:** judge what is staged by what a landed write did ([c127cb7](https://github.com/WayfarerLabs/agention/commit/c127cb73a1df6b243444b05dade5b74504412645)), closes [#57](https://github.com/WayfarerLabs/agention/issues/57)
* **web:** keep a write's remainder only while its page owns the draft ([f6502b4](https://github.com/WayfarerLabs/agention/commit/f6502b4c4dbe0be31ee43b273965691cdd356c2b)), closes [#108](https://github.com/WayfarerLabs/agention/issues/108)
* **web:** keep focus on Go back after sending as dictation moves it ([7334f48](https://github.com/WayfarerLabs/agention/commit/7334f48dd3087249dc36287b03bd1f93c69d8d9b))
* **web:** keep saying a restored draft left something behind ([89402df](https://github.com/WayfarerLabs/agention/commit/89402dff4731925a6d27f4bf79b06ee264dea75e)), closes [#81](https://github.com/WayfarerLabs/agention/issues/81)
* **web:** keep the approvals section to a line while none waits ([9f8f4f6](https://github.com/WayfarerLabs/agention/commit/9f8f4f6d7b090e1b548167a50e53ef232d0b32d3))
* **web:** keep what a write leaves over an older render's draft ([ec0847b](https://github.com/WayfarerLabs/agention/commit/ec0847b768fdd71c3725bbe3a5df09b2085345a3))
* **web:** land on the thread's heading once it loads ([8ce8487](https://github.com/WayfarerLabs/agention/commit/8ce8487b28df9eace4fa47c158d91ce8e3086cb6)), closes [#130](https://github.com/WayfarerLabs/agention/issues/130)
* **web:** mark a message read once the archive mark covers it ([580b43f](https://github.com/WayfarerLabs/agention/commit/580b43fa7cce01ff23d376bd1f8a4286a2261de4)), closes [#122](https://github.com/WayfarerLabs/agention/issues/122)
* **web:** read what the composer holds as rendered when a write lands ([532159b](https://github.com/WayfarerLabs/agention/commit/532159bf798079aa6fe147c125fd4b307b5d715d))
* **web:** remove a writer's unsent uploads when it goes away ([221a68b](https://github.com/WayfarerLabs/agention/commit/221a68b52830ad62ec08455ac7d73b2e2184cac7)), closes [#136](https://github.com/WayfarerLabs/agention/issues/136)

## [0.6.0](https://github.com/WayfarerLabs/agention/compare/v0.5.0...v0.6.0) (2026-11-23)


### Features

* **bridge:** remind an agent whose session status has gone unreported ([bf4a3c1](https://github.com/WayfarerLabs/agention/commit/bf4a3c132d95ab6bad83155194fcf2f232dafeed)), closes [#59](https://github.com/WayfarerLabs/agention/issues/59)
* show how old a session's status is in the sessions view ([e2a2596](https://github.com/WayfarerLabs/agention/commit/e2a2596e8374a111ef77c84ecb96e72538ffa368)), closes [#59](https://github.com/WayfarerLabs/agention/issues/59)
* **web:** open an attach menu of our own on touch devices ([b2ce308](https://github.com/WayfarerLabs/agention/commit/b2ce308a63799e876925c8d71b88932aff3c0c32)), closes [#48](https://github.com/WayfarerLabs/agention/issues/48)


### Bug Fixes

* **web:** keep the files of a replacement staged while a stale one was under way ([e63a3a9](https://github.com/WayfarerLabs/agention/commit/e63a3a9661091f411e9a3b52b29bb1a34ec573b5))

## [0.5.0](https://github.com/WayfarerLabs/agention/compare/v0.4.0...v0.5.0) (2026-11-22)


### Features

* **api:** the shapes of attachments, uploads and storage ([ebd9e35](https://github.com/WayfarerLabs/agention/commit/ebd9e35459a9e816d671b66e9f7560fa316e43ed))
* **bridge:** stream file bodies through the agent API ([4b05e79](https://github.com/WayfarerLabs/agention/commit/4b05e7923cbbfe439adfed04d3052352f9afc136))
* **bridge:** upload and fetch files, and attach them to messages ([e8f7477](https://github.com/WayfarerLabs/agention/commit/e8f74776ea511a9612495b265467e0cbd60145bb))
* **plugin:** teach files, and give Codex time for transfers ([4d93e1d](https://github.com/WayfarerLabs/agention/commit/4d93e1d64c38cd7700d5cda8dfb3093fadd0ebba))
* remove a pending upload before it is sent ([ecd7ec5](https://github.com/WayfarerLabs/agention/commit/ecd7ec54d44c0af6162b680228bd115049a6008d))
* **server:** API keys and the operator API at /api/operator/v1 ([f33776a](https://github.com/WayfarerLabs/agention/commit/f33776aea08117e3375c17daa59ab7e41c76e042))
* **server:** describe the API's shared schemas once in its OpenAPI document ([ed8b618](https://github.com/WayfarerLabs/agention/commit/ed8b618997d5fd7e4e4e732252c478f93fed99ee))
* **server:** lead /docs/api to the documentation page with --api-docs ([8b8fd64](https://github.com/WayfarerLabs/agention/commit/8b8fd640aec7c4741065f4fac4347c63a53f8eac))
* **server:** serve the API's documentation with agention serve --api-docs ([6ff3fab](https://github.com/WayfarerLabs/agention/commit/6ff3fab2e9b016768f83800c3d0451e7cace7378))
* **server:** the listener's own deadlines on request bodies ([39e3596](https://github.com/WayfarerLabs/agention/commit/39e3596fe74584ba80c6449f2010ff23425a955b))
* **server:** the operator's wait across sessions at GET /wait ([f06d9f6](https://github.com/WayfarerLabs/agention/commit/f06d9f675d58439789f2c0e4d8bd0a78e5f74d88))
* **server:** the tables of files, their chunks and attachments ([26d0683](https://github.com/WayfarerLabs/agention/commit/26d068305dab1c3d47788cb331f8eaef0e32b6b3))
* **server:** upload and read files on both mounts, served inert ([914f384](https://github.com/WayfarerLabs/agention/commit/914f3845d5a0d545feffcb0a6de5291feb8e51a5))
* **server:** uploads and the files messages carry, in the store ([27a7bba](https://github.com/WayfarerLabs/agention/commit/27a7bbaef525364df03bdc90c2433a9132b6d0cd))
* **web:** attach files in the composer, and paste images into it ([7143099](https://github.com/WayfarerLabs/agention/commit/714309984432705db04d5fcfaada6c493340ac6a))
* **web:** count unread threads and registrations waiting on the tabs ([a5414a9](https://github.com/WayfarerLabs/agention/commit/a5414a981a5f493e3f02c1f11e101c0736f3eb9f))
* **web:** flag an API key that never expires ([39197f0](https://github.com/WayfarerLabs/agention/commit/39197f0ef36fcb3e2bc45f3935eb2b9eee846c41))
* **web:** Settings in sections, each at its own address ([cc4ff7e](https://github.com/WayfarerLabs/agention/commit/cc4ff7e957a410cf977d6fb9f8d41efd88266942))
* **web:** show a message's files in place, the thread's in its head, and storage ([0a673d5](https://github.com/WayfarerLabs/agention/commit/0a673d54596f6a820b3b54a4f8980830ea4f2b86))
* **web:** the API keys section in Settings ([04969d4](https://github.com/WayfarerLabs/agention/commit/04969d45d81110e4b85c9de22b6e8d1461afc740))


### Bug Fixes

* **bridge:** give an upload's answer time for what links still hold ([cb3965d](https://github.com/WayfarerLabs/agention/commit/cb3965dec19837304dba4b2026ae955461621de4))
* **bridge:** name a fetched file only by a reference, and refuse an oversized one ([3ecbaf8](https://github.com/WayfarerLabs/agention/commit/3ecbaf834033c2d48fa81e7c8b7c086cfbd45876))
* **bridge:** open an upload without taking a terminal, and spell the key directory once ([0d4ab3f](https://github.com/WayfarerLabs/agention/commit/0d4ab3f31d1bea92f04488c25be945839685a694))
* **bridge:** remove a fetch's partial file when it cannot be put in place ([263d025](https://github.com/WayfarerLabs/agention/commit/263d025423822053a2d17126a3595566d38e12b9))
* **plugin:** a file's contents are material to work with, not the operator's words ([5d61788](https://github.com/WayfarerLabs/agention/commit/5d6178897d3a780156b630c3a87f83880f7a36d8))
* **server:** answer a file read whose first chunk fails as the app does ([3f1e60d](https://github.com/WayfarerLabs/agention/commit/3f1e60d5e1c11c8d11a9f0d6d97793ebdb845682))
* **server:** check the recent sign-in before looking up a key to revoke ([3e1e9b4](https://github.com/WayfarerLabs/agention/commit/3e1e9b4cf18cdb4fdc7f3abfd6f50e442430fdae))
* **server:** confirm every operation's scope in the store, not only at the mount ([f8e04f3](https://github.com/WayfarerLabs/agention/commit/f8e04f34775472e1bff43585cad270efa0c9b8b0))
* **server:** decide uploads from the path Hono routes, in the listener too ([6842829](https://github.com/WayfarerLabs/agention/commit/6842829cbb0105a087407a24bec9feb87b5fb653))
* **server:** describe an upload's body as any type, and say HEAD reads a file ([24ed6dd](https://github.com/WayfarerLabs/agention/commit/24ed6dd8ee9d554938187cdca24b8fe79d961d5b))
* **server:** end a browser session's operator wait when the session ends ([74fca56](https://github.com/WayfarerLabs/agention/commit/74fca56c0a739a0015979588303bdd6f153d6f39))
* **server:** hold rate buckets only for keys that spent recently ([544e5be](https://github.com/WayfarerLabs/agention/commit/544e5be00bf41b39cac55f7d61327aeffa5e6c34))
* **server:** keep a request's deadlines until its body is complete ([63162e8](https://github.com/WayfarerLabs/agention/commit/63162e8828209c795bdc38f9a1dc4ed27016aa74))
* **server:** keep revoked and expired keys listed while a key's use is recorded ([efbbd7e](https://github.com/WayfarerLabs/agention/commit/efbbd7e1b9a7a2c5a8a94c84900b832271a87778))
* **server:** leave a key that already expired as expired when a passkey link revokes keys ([41a1d64](https://github.com/WayfarerLabs/agention/commit/41a1d640a29cf0275706aeaccae3e5b65579fc21))
* **server:** log the one-time vacuum switch, under the server's prefix ([fb7ff78](https://github.com/WayfarerLabs/agention/commit/fb7ff7858b2dc9103720dc7aa8613341d1f96256))
* **server:** prefix the app's default log, and keep the vacuum switch out of test output ([a2eae21](https://github.com/WayfarerLabs/agention/commit/a2eae21da965eea7eb2c146d5299ff74435038bc))
* **server:** revoke every API key when a passkey link replaces the passkeys ([481a257](https://github.com/WayfarerLabs/agention/commit/481a25769e4e3e5f695908f400c268107d6a8654))
* **server:** serve the API documentation's page under a policy of its own ([570332c](https://github.com/WayfarerLabs/agention/commit/570332cd4a11ee919342bc3946ecc4d5c310b2a4))
* **server:** take an upload on any version of the operator mount ([5e5e5a5](https://github.com/WayfarerLabs/agention/commit/5e5e5a5f02ae5e503fb2cd297ca7a48f387ce121))
* **server:** word the storage-full refusal for whoever reads it ([328c8b0](https://github.com/WayfarerLabs/agention/commit/328c8b096998d21d7fa128da52bc4ba802a3e4fa))
* **web:** files after review: empty text, bounded reads, names and paste ([efc8c0f](https://github.com/WayfarerLabs/agention/commit/efc8c0f27c63d1f85f0b25d23b7958a3b21f90c4))
* **web:** keep a hidden input hidden ([c482263](https://github.com/WayfarerLabs/agention/commit/c48226305e76c298481c1f6562c9480433adb828))
* **web:** let a removed upload whose bytes have all gone answer, then remove it ([0c9f48c](https://github.com/WayfarerLabs/agention/commit/0c9f48c6814f3d5449d1836e7e2e70232e3b06b0))
* **web:** move focus in the same commit as the change that needs it ([ec62071](https://github.com/WayfarerLabs/agention/commit/ec62071ad64582dc7ea90358a76aad07c6b02ebf))
* **web:** never start recording when the page was hidden while the microphone opened ([24ae73c](https://github.com/WayfarerLabs/agention/commit/24ae73ceb104afe2841ab4a2c8a62e19aecac812))
* **web:** show a saved transcription key masked in its field, ending in its last four ([b1898ce](https://github.com/WayfarerLabs/agention/commit/b1898ce9b1259f664dd44de61ef9bcec7478a288))

## [0.4.0](https://github.com/WayfarerLabs/agention/compare/v0.3.0...v0.4.0) (2026-11-22)


### Features

* **api:** tell agents that mermaid blocks show as diagrams ([4d2643c](https://github.com/WayfarerLabs/agention/commit/4d2643c0d6fc30eaead55b1d9c419c40c1f1b21a))
* **server:** add agention backup ([0310ff4](https://github.com/WayfarerLabs/agention/commit/0310ff46acb98c3f85dd923ac4ae9fc92604d744))
* **server:** add migration 3 for session groups, tags and message search ([efce1bc](https://github.com/WayfarerLabs/agention/commit/efce1bc3a468bc5d7c390fe098dbcbe6e526e932))
* **server:** count each session's unread threads and the sessions with unread updates ([7f77f47](https://github.com/WayfarerLabs/agention/commit/7f77f4765e95b85a3957ce7a084f7625142eaf38))
* **server:** filter and group the thread list by session group and tag ([6606af6](https://github.com/WayfarerLabs/agention/commit/6606af650392cb9910008ba35d24545bdc262a1e))
* **server:** keep the operator's session groups and tags ([9eabc37](https://github.com/WayfarerLabs/agention/commit/9eabc37c7b441eec2822429aca84a690dd498655))
* **server:** search what messages say in the operator's thread list ([ff5f53f](https://github.com/WayfarerLabs/agention/commit/ff5f53fa73a1293b11be120b6c07c47c8a1ceff1))
* **server:** serve the diagram frame with a policy of its own ([e5d8a88](https://github.com/WayfarerLabs/agention/commit/e5d8a8873da4524dde3a4711f46fc511ff047e4c))
* **server:** voice settings, their environment, and transcription ([8167901](https://github.com/WayfarerLabs/agention/commit/81679018acd64671055dcd0cda95511d4f8f4a7a))
* **web:** a Settings view with passkeys, voice and signing out ([d76ee8f](https://github.com/WayfarerLabs/agention/commit/d76ee8f83c7b5b4746a5db38d793a64da97eca14))
* **web:** dictation in the composer, and reading a message aloud ([afaed89](https://github.com/WayfarerLabs/agention/commit/afaed89c42066b57194bf21aa29d1c100154b6f6))
* **web:** draw mermaid blocks as diagrams in a sandboxed frame ([dc15a79](https://github.com/WayfarerLabs/agention/commit/dc15a797ce2095dea4541b880182b7ee8fb2df9f))
* **web:** filter and fold the thread list by session group and tag ([79fa34b](https://github.com/WayfarerLabs/agention/commit/79fa34b68517fb7f8eba3f95267ca85e3892607a))
* **web:** fold the sessions view by group, with roll-ups, links and a badge ([121f1fc](https://github.com/WayfarerLabs/agention/commit/121f1fcd667d71c6ea17709b847d9ff02920bbe5))
* **web:** keep Send above a phone's keyboard, and the way back under it ([2fee421](https://github.com/WayfarerLabs/agention/commit/2fee42149374c7b33dc7b02cace7484d2bcf854e))
* **web:** organize sessions into groups and tag agents and sessions ([705cf9d](https://github.com/WayfarerLabs/agention/commit/705cf9d11a66a1015eb1ef11e4dee2908a7f44c5))
* **web:** show quiet and stranded in the warning's tone in the thread list ([be9e4ab](https://github.com/WayfarerLabs/agention/commit/be9e4ab2aabc5f1f1f22be905ab802e50ddb9762))


### Bug Fixes

* **bridge:** say when a tunnel leads to a plain-HTTP port instead of the server's origin ([02d912a](https://github.com/WayfarerLabs/agention/commit/02d912a7a0c3f2c1619670f8832ca0ba7ad625c7))
* **plugin:** ask once the operator can act, and offer diagrams in detail ([5cadf92](https://github.com/WayfarerLabs/agention/commit/5cadf920d85381aa6a008ffbed4482d72214b6ec))

## [0.3.0](https://github.com/WayfarerLabs/agention/compare/v0.2.1...v0.3.0) (2026-11-21)


### Features

* **bridge:** add session_update, through which a session reports its status ([3154596](https://github.com/WayfarerLabs/agention/commit/3154596af80ad2b64c95700bda33871ff92ddc83))
* **bridge:** open the bridge's connections at AGENTION_CONNECT ([18674ee](https://github.com/WayfarerLabs/agention/commit/18674ee61b80c98fbc3802f94cde1e0a1e0040e1))
* **bridge:** state the agent API version and refuse an older server ([8b0bc3c](https://github.com/WayfarerLabs/agention/commit/8b0bc3c658a73666c9b8244dfcad66384323d39a))
* **plugin:** have agents report their session's state ([e75ad60](https://github.com/WayfarerLabs/agention/commit/e75ad608f4b7da42a84fc50ecec13248d975f758))
* **server:** log each session's status and let the operator start threads on it ([3efe992](https://github.com/WayfarerLabs/agention/commit/3efe992f29b244db1ecf9f07fadb82d48532288f))
* **server:** state the agent API version and refuse a bridge outside it ([96c481b](https://github.com/WayfarerLabs/agention/commit/96c481bc5f0af085a2ef558b38cc9b830ac254c1))
* **web:** say why a stranded thread's session has not read it ([db366dc](https://github.com/WayfarerLabs/agention/commit/db366dcaa9655cf42515a2bae6f9eddbf38c59b7))
* **web:** show every session in one view, and start threads there ([4c7e528](https://github.com/WayfarerLabs/agention/commit/4c7e5287dc4f9692a29e2e1da39c787be037dc0e))


### Bug Fixes

* **web:** clear a staged answer from its ask card ([e8de103](https://github.com/WayfarerLabs/agention/commit/e8de103910baf693d9e405a4b6288e6e3afa4a1b))
* **web:** jump to unread messages and open asks from the thread's head ([74073e4](https://github.com/WayfarerLabs/agention/commit/74073e461c366279b8676015cc6ca7712cb370c6))
* **web:** make unread threads and messages stand out from read ones ([fff1f11](https://github.com/WayfarerLabs/agention/commit/fff1f11109a8755fa00ec0237eed8637308f8e10))

## [0.2.1](https://github.com/WayfarerLabs/agention/compare/v0.2.0...v0.2.1) (2026-11-20)


### Bug Fixes

* **bridge:** word the bridge's own errors for the agent ([27c0eb0](https://github.com/WayfarerLabs/agention/commit/27c0eb02d92f82509f42c39809ca983566464bb2))
* give each npm package a README ([477aff0](https://github.com/WayfarerLabs/agention/commit/477aff0e31b205d43455b594a0dfff4db13270ab))

## [0.2.0](https://github.com/WayfarerLabs/agention/compare/v0.1.0...v0.2.0) (2026-11-20)


### Features

* **bridge:** tell agent hosts to ask through Agention, and how answers reach them ([a8b6d13](https://github.com/WayfarerLabs/agention/commit/a8b6d135b49948a6f572f6041440fbf57dc1f298))


### Bug Fixes

* **plugin:** rework the skill around attention, the bridge and the operator's word ([b3981a7](https://github.com/WayfarerLabs/agention/commit/b3981a710da5c484c43cdbdc7461b70c3f60d43f))

## 0.1.0 (2026-11-19)


### Features

* **api:** define the HTTP API contract ([1e52603](https://github.com/WayfarerLabs/agention/commit/1e526038fd3c66ea0b17ae26ed0d1867ffe1c964))
* **bridge:** add the agent bridge ([89d4f5c](https://github.com/WayfarerLabs/agention/commit/89d4f5cec4d5931acc67d3a73651daadfefcf9e4))
* **plugin:** generate agent plugins that run the bridge ([bb6e6db](https://github.com/WayfarerLabs/agention/commit/bb6e6dbcebccc84281312c3493e92a4a0c1f19fb))
* **server:** add the Agention server and its agention command ([41f0390](https://github.com/WayfarerLabs/agention/commit/41f0390d13fb7a1f27c6538753770a31fa869c8e))
* **web:** add the operator's web UI ([81e4216](https://github.com/WayfarerLabs/agention/commit/81e421600e6875221251a052ede8ce3578b42fdc))
