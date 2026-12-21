=== Modern Classic Editor ===
Contributors: PeopleInside
Tags: tinymce, classic editor, gutenberg, dark mode, wysiwyg, editor
Requires at least: 6.0
Tested up to: 7.1.4
Requires PHP: 7.4
Stable tag: 1.5.4
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

A modern editor for WordPress. Disables Gutenberg and replaces the classic editor with modern TinyMCE (version 7 or 8), loaded via CDN or offline, featuring dark mode support and an advanced toolbar.

== Description ==

Modern Editor solves two common problems:

1. **Outdated TinyMCE**: WordPress includes an internally outdated version of TinyMCE. This plugin replaces it with modern TinyMCE (major version 7 or 8, selectable from settings), loaded via CDN (jsDelivr) or entirely offline, under the GPL license, without requiring any accounts or API keys.
2. **User Experience**: It provides a clean interface with dark mode support and an advanced toolbar ready to use out of the box.

== Frequently Asked Questions ==

= Are the offline TinyMCE files legal to distribute? =

Yes. TinyMCE is distributed by Tiny Technologies under the GNU GPLv2 or later license. The files included in the plugin (and those downloadable from the settings) come directly from the official "tinymce" package published on npm, without any modifications to the code. The GPL license is explicitly declared in the editor initialization (`license_key: 'gpl'`).

== Disclaimer ==

This software is provided "AS IS", without any warranty. While it has been tested and reasonable efforts are made to ensure security and reliability, no guarantees are provided. As an open project, anyone may contribute or report issues, but this does not imply endorsement or liability from the maintainers.

You use this software entirely at your own risk. The authors and contributors are not liable for any damages, data loss, or unexpected behavior resulting from its use, modification, or distribution. Always review and test the code independently before deploying it in critical or production environments.

== Changelog ==

= 1.5.4 =
* Fix: WP Dark Mode's Light/Dark switch in the admin bar now works inside the block editor (Gutenberg), without reloading, and the editor opens in the saved mode. Requires admin dark mode and "Block Editor Dark Mode" to be enabled in WP Dark Mode.
* Fix: with a WP Dark Mode theme active, the title and content of the block editor are no longer hidden behind an opaque layer.
* Fix: the bottom bar of the block editor is now dark too.

= 1.5.3 =
* Fix: WP Dark Mode's admin dark mode is now applied to the whole post/page edit screen when Modern Classic Editor is in use. WP Dark Mode assumed these screens were Gutenberg and did not load its admin script, so only the editor stayed dark. The block editor is not affected.
* Fix: added a `tinymce.editors` compatibility property (removed in recent TinyMCE versions) on classic edit screens where WP Dark Mode is active, preventing a JavaScript error when toggling dark mode.

= 1.5.2 =
* Fix: the front-end YouTube playlist menu (previous/next buttons, video titles, labels) now follows the visitor's browser language (Italian or English) instead of always using the site language. If the browser uses neither, the site language is used as fallback; the new `mce_frontend_language` filter can force `it` or `en`.
* Fix: playlist video titles fetched from YouTube are now requested and cached per language, so Italian titles are no longer served to English visitors (and vice versa).
* Fix: the playlist badge labels rendered by the server (and possibly stored by page caches) are re-aligned to the visitor's language in the browser.
* Improvement: added accessible "Previous video" / "Next video" labels (Italian and English) to the playlist menu buttons.

= 1.5.1 =
* Security: validate YouTube iframe postMessage origins against exact trusted hostnames, rejecting spoofed domains.

= 1.5.0 =
* Fix: YouTube subtitles and automatic translation now activate strictly on videos with explicit `cc_lang_pref=<lang>` in the URL (and not `cc_load_policy=0`), actively preventing YouTube's browser-wide sticky caption setting from leaking onto normal embeds while preserving query parameters across WordPress oEmbed and enlarged video popups (e.g., PI Video Popup).
* Improvement: enhanced Classic Editor dark mode readability for colored page text and light-highlighted blocks using non-destructive contrast adaptation (leaving saved post HTML untouched).
* Fix: improved dark mode styling for TinyMCE's Preview modal, TinyMCE dropdown menus, Classic Block modal header, and the WordPress Preview dropdown menu (including WordPress 6.6+/6.7+ `editor-preview-dropdown__popover-content`) so they no longer appear bright white.
* Feature: YouTube playlists (`list=...`, `/playlist?list=...`, `/embed/videoseries`, `listType=playlist`, `playlist=...`) now display a subtle dark-blue indicator in the editor and a discrete top-left playlist icon overlaid on published embeds (hidden while blocked behind cookie consent overlays, dimmed during playback and sharp on hover/open) with a dropdown track menu, real video titles preloaded before playback, and a refresh/retry button.

= 1.4.9 =
* Fix: resolved a JavaScript crash ("This block has encountered an error and cannot be previewed") when loading a page containing a Classic block (core/freeform) in the Gutenberg block editor. `window.wp.oldEditor` was overwritten by WordPress's inline compatibility script with `@wordpress/editor` (which lacks `.initialize()`), and `window.wpEditorL10n` / inline Classic block initialization now safely preserve TinyMCE 7/8 configuration and shims.

= 1.4.8 =
* Fix: corrected the plugin version number (header, MCE_PLUGIN_VERSION and Stable tag) that was still 1.4.6 in the 1.4.7 package, which made automatic updates fail with "installed version did not change". Includes all 1.4.7 changes.

= 1.4.7 =
* Fix: automatic translation of YouTube captions on the front end stopped working. The script threw "player.loadModule is not a function", which also prevented reading the available tracks, and then "player.setOption is not a function".
* Fix: loadModule and getOption are now called separately, so a missing method no longer blocks the others.
* Fix: if YouTube no longer exposes a player method (e.g. setOption), the command is now sent directly to the iframe via postMessage.
* Improvement: with ?mceytdebug=1, the console now lists the methods and modules the player actually exposes, to make troubleshooting easier.

= 1.4.6 =
* Fix: gli embed YouTube ora conservano i parametri del player (cc_load_policy, cc_lang_pref, hl, rel, ecc.), quindi i sottotitoli in italiano restano attivi.
* Nuovo: sul front-end, per gli iframe YouTube con cc_lang_pref, se il video non ha i sottotitoli nella lingua richiesta viene attivata la traduzione automatica di YouTube (funzione sperimentale, disattivabile con il filtro mce_youtube_caption_translation).

= 1.4.5 =
* better self-update code

= 1.4.3 =
* Fix: Critical bug in updater where cache key was incorrectly set to TTL value, causing potential API rate limiting.
* Fix: Added `github-releases.githubusercontent.com` to the trusted CDN host allowlist, preventing silent download blocks during auto-updates.
* Change: GitHub release cache reduced from 12 to 2 hours, so new releases are detected sooner.
* Tested up to WordPress 7.1.4.

= 1.4.2 =
* Fix: Risolto l'errore "Media embed handler threw unknown error" nell'inserimento o incolla di link video (YouTube, Vimeo, ecc.): media_url_resolver è ora completamente conforme alla specifica asincrona basata su Promise di TinyMCE 7 e 8, garantendo risoluzione robusta, gestione oEmbed e fallback sicuro.

= 1.4.1 =
* Fix: Risolto il problema con l'inserimento di più video nell'editor: ogni video (iframe o blocco multimediale) viene ora isolato nel proprio paragrafo separato, impedendo collisioni di layout, sovrapposizioni e corruzione del markup HTML.
* Fix: Risolto il supporto per i link video di YouTube con minutaggio iniziale (es. ?t=2824 o 47m4s): il timestamp viene ora convertito e inserito nel formato start=secondi supportato dal player embed sia nell'editor sia al salvataggio.
* Feature: Implementato media_url_resolver personalizzato per gestire in modo robusto URL di YouTube e Vimeo (inclusi timestamp e playlist) nei dialoghi multimediali di TinyMCE.
* Feature: Aggiornati extended_valid_elements per supportare iframe completi con attributi moderni (allow, sandbox, referrerpolicy) e tag video/audio HTML5.

= 1.4.0 =
* Feature: Choose default editor between Modern Classic Editor and Block Editor (Gutenberg) in plugin settings.
* Feature: Allow users to switch editors when creating or editing posts and pages, configurable in settings.
* Feature: Direct "Add New (Classic)" and "Add New (Blocks)" submenu links under Posts and Pages and in the top Admin Bar (+ New).
* Feature: Row actions "Edit (Classic)" and "Edit (Blocks)" in post and page listing tables.
* Feature: One-click editor switcher sidebar metabox in the editor with confirmation and content preservation.
* Fix: Anchor link button is now strictly highlighted/active only for anchor links (#) and bookmarks, resolving the issue where regular links activated both buttons.
* Fix: Double-clicking standard links opens the standard link dialog instead of the anchor dialog.
* Feature: Add image alignment and text wrapping options (align left/right with text wrap, center, inline) to allow writing text near images.
* Feature: Quick image alignment context toolbar when clicking images in the editor.
* Feature: Support image alignment in WordPress Media Library insertion modal and image dialog class list.
* Setting: Add option in settings to toggle image alignment and text wrapping controls.

= 1.3.9 =
* Maintenance release.
* Improved update - fix

= 1.3.8 =
* Update release workflow to include version in ZIP name.
* Refactor MCE_Updater class for clarity and efficiency.

= 1.3.7 =
* Fix: replace unsafe HTML decode in editor init.

= 1.3.4 =
* Initial structured release.
