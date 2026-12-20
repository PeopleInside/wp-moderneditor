/**
 * Modern Classic Editor - sottotitoli YouTube mirati, icona playlist in sovrimpressione e selettore video (frontend).
 *
 * Funzionalità:
 *  1. Sottotitoli mirati per URL:
 *     - Attiva e traduce i sottotitoli SOLO sugli iframe che contengono `cc_lang_pref=XX`
 *       (e non `cc_load_policy=0`).
 *     - Sui video privi di `cc_lang_pref=` (e senza `cc_load_policy=1`), disattiva all'avvio
 *       (incluso durante il caricamento asincrono del modulo `captions` su `onApiChange`)
 *       eventuali sottotitoli ereditati dal localStorage/cookie condiviso di YouTube nella stessa pagina.
 *  2. Icona & Menu Playlist YouTube:
 *     - Su ogni embed YouTube che è una playlist, mostra una piccola icona discreta semi-trasparente
 *       nell'angolo inferiore sinistro del video prima che parta (si nasconde durante la riproduzione).
 *     - Cliccando l'icona si apre il menu interno con tutti i video della playlist (con titoli e
 *       miniature) per passare subito a qualsiasi altro video.
 */
( function () {
	'use strict';

	var cfg = window.mceYtFrontend || {};
	var CAPTIONS_ENABLED = cfg.captionsEnabled !== false;
	var PLAYLIST_BADGE_ENABLED = cfg.playlistBadge !== false;
	/**
	 * Lingua dell'interfaccia front-end ('it' | 'en').
	 * Priorità: 1) lingua forzata dal filtro PHP `mce_frontend_language`;
	 * 2) lingua del browser del visitatore (prima lingua preferita tra italiano/inglese);
	 * 3) lingua del sito (WordPress) come ripiego quando il browser usa un'altra lingua.
	 */
	function detectLang() {
		if ( cfg.forceLang === 'it' || cfg.forceLang === 'en' ) {
			return cfg.forceLang;
		}
		var prefs = [];
		try {
			if ( navigator.languages && navigator.languages.length ) {
				prefs = [].slice.call( navigator.languages );
			} else if ( navigator.language ) {
				prefs = [ navigator.language ];
			}
		} catch ( e ) {}
		for ( var i = 0; i < prefs.length; i++ ) {
			var base = String( prefs[ i ] || '' ).toLowerCase().split( /[-_]/ )[ 0 ];
			if ( base === 'it' || base === 'en' ) {
				return base;
			}
		}
		if ( cfg.isItalian !== undefined ) {
			return cfg.isItalian ? 'it' : 'en';
		}
		return ( document.documentElement.lang || '' ).toLowerCase().indexOf( 'it' ) === 0 ? 'it' : 'en';
	}
	var LANG = detectLang();
	var IS_ITALIAN = LANG === 'it';
	var AJAX_URL = cfg.ajaxUrl || '';
	var REST_URL = cfg.playlistRestUrl || '';

	var DEBUG = /[?&]mceytdebug=1/.test( window.location.search );
	var MAX_TRIES = 25;
	var apiState = 0; // 0 = non richiesta, 1 = in caricamento, 2 = pronta
	var queue = [];
	var titleCache = {};
	var listItemsCache = {};
	var sourceVideoPrefs = {};
	var sourceListPrefs = {};
	var playlistStates = [];
	var activeContexts = [];
	var nextListenerId = 1;
	var lastCaptionActivationAt = 0;

	function log() {
		if ( DEBUG && window.console ) {
			window.console.log.apply( window.console, [ '[MCE YT]' ].concat( [].slice.call( arguments ) ) );
		}
	}

	function isYoutubeEmbed( src ) {
		return /^(?:https?:)?\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed(?:[\/?]|$)/i.test( String( src || '' ).trim() );
	}

	function isYoutubeOrigin( origin ) {
		try {
			var url = new URL( origin );
			return url.origin === origin && ( url.protocol === 'http:' || url.protocol === 'https:' ) && ! url.port &&
				( url.hostname === 'youtube.com' || url.hostname === 'www.youtube.com' ||
					url.hostname === 'youtube-nocookie.com' || url.hostname === 'www.youtube-nocookie.com' );
		} catch ( e ) {
			return false;
		}
	}

	function isNocookieEmbed( src ) {
		return /youtube-nocookie\.com/i.test( String( src || '' ) );
	}

	function getFrameSrc( el ) {
		if ( ! el ) {
			return '';
		}
		var attrs = [ 'src', 'data-src-cmplz', 'data-src', 'data-lazy-src', 'data-litespeed-src', 'data-cmplz-src', 'data-orig-src' ];
		for ( var i = 0; i < attrs.length; i++ ) {
			var v = el.getAttribute( attrs[ i ] ) || '';
			if ( v && isYoutubeEmbed( v ) ) {
				return v;
			}
		}
		return el.getAttribute( 'src' ) || '';
	}

	function hasDisabledCaptions( src ) {
		return /[?&;](?:amp;|#038;)?cc_load_policy=0(?:&|&amp;|&#038;|#|$)/i.test( src );
	}

	function hasForcedCaptions( src ) {
		return /[?&;](?:amp;|#038;)?cc_load_policy=1(?:&|&amp;|&#038;|#|$)/i.test( src );
	}

	function extractParam( src, key ) {
		var re = new RegExp( '[?&;](?:amp;|#038;)?' + key + '=([^&#]+)', 'i' );
		var m = String( src || '' ).match( re );
		if ( ! m ) {
			return '';
		}
		try {
			return decodeURIComponent( m[ 1 ].replace( /&amp;|&#038;/gi, '' ) );
		} catch ( e ) {
			return m[ 1 ];
		}
	}

	function getLang( src ) {
		if ( hasDisabledCaptions( src ) ) {
			return '';
		}
		var m = String( src || '' ).match( /[?&;](?:amp;|#038;)?cc_lang_pref=([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)?)(?:&|&amp;|&#038;|#|$)/ );
		return m ? m[ 1 ] : '';
	}

	function extractEmbedVideoId( src ) {
		var m = String( src || '' ).match( /\/embed\/+([a-zA-Z0-9_-]{11})(?:[?&#/]|$)/i );
		return ( m && m[ 1 ] !== 'videoseries' ) ? m[ 1 ] : '';
	}

	function buildPrefFromSrc( src ) {
		return {
			lang: getLang( src ),
			forcedCaptions: hasForcedCaptions( src ),
			hl: extractParam( src, 'hl' ),
			disabled: hasDisabledCaptions( src )
		};
	}

	function hasActiveCaptionPref( pref ) {
		return !! ( pref && ! pref.disabled && ( pref.lang || pref.forcedCaptions ) );
	}

	function recordSourceCaptionPrefs( el, src ) {
		if ( ! el || ( el.getAttribute && el.getAttribute( 'data-pivp-popup' ) === '1' ) || ! isYoutubeEmbed( src ) ) {
			return;
		}
		var pref = buildPrefFromSrc( src );
		if ( ! hasActiveCaptionPref( pref ) ) {
			return;
		}
		var vid = extractEmbedVideoId( src );
		if ( vid ) {
			sourceVideoPrefs[ vid ] = pref;
		}
		var listId = extractParam( src, 'list' );
		if ( listId ) {
			sourceListPrefs[ listId ] = pref;
		}
		var explicitPl = extractParam( src, 'playlist' );
		if ( explicitPl ) {
			explicitPl.split( ',' ).forEach( function ( rawId ) {
				var id = rawId.trim();
				if ( /^[a-zA-Z0-9_-]{11}$/.test( id ) ) {
					sourceVideoPrefs[ id ] = pref;
				}
			} );
		}
	}

	function findInheritedCaptionPref( el, src ) {
		if ( ! el || ! isYoutubeEmbed( src ) ) {
			return null;
		}
		var isPopup = ( el.getAttribute && el.getAttribute( 'data-pivp-popup' ) === '1' );
		if ( ! isPopup ) {
			return null;
		}
		var vid = extractEmbedVideoId( src );
		var listId = extractParam( src, 'list' );

		if ( vid && hasActiveCaptionPref( sourceVideoPrefs[ vid ] ) ) {
			return sourceVideoPrefs[ vid ];
		}
		if ( listId && hasActiveCaptionPref( sourceListPrefs[ listId ] ) ) {
			return sourceListPrefs[ listId ];
		}

		var allFrames = document.getElementsByTagName( 'iframe' );
		for ( var i = 0; i < allFrames.length; i++ ) {
			var other = allFrames[ i ];
			if ( other === el || ( other.getAttribute && other.getAttribute( 'data-pivp-popup' ) === '1' ) ) {
				continue;
			}
			var oSrc = getFrameSrc( other );
			if ( ! isYoutubeEmbed( oSrc ) ) {
				continue;
			}
			var oPref = buildPrefFromSrc( oSrc );
			if ( ! hasActiveCaptionPref( oPref ) ) {
				continue;
			}
			var oVid = extractEmbedVideoId( oSrc );
			var oList = extractParam( oSrc, 'list' );
			if ( ( vid && oVid === vid ) || ( listId && oList === listId ) ) {
				return oPref;
			}
		}
		return null;
	}

	function getPlaylistInfo( src ) {
		var s = String( src || '' );
		if ( ! isYoutubeEmbed( s ) ) {
			return null;
		}
		var listId = extractParam( s, 'list' );
		var listType = extractParam( s, 'listType' ).toLowerCase();
		var playlistParam = extractParam( s, 'playlist' );
		var isSeries = /\/embed\/videoseries\b/i.test( s );

		var explicitIds = [];
		if ( playlistParam ) {
			playlistParam.split( ',' ).forEach( function ( rawId ) {
				var id = rawId.trim();
				if ( /^[a-zA-Z0-9_-]{11}$/.test( id ) && explicitIds.indexOf( id ) === -1 ) {
					explicitIds.push( id );
				}
			} );
		}

		if ( ! isSeries && ! listId && listType !== 'playlist' && explicitIds.length < 2 ) {
			return null;
		}

		var currentVideoId = extractEmbedVideoId( s );

		return {
			listId: listId,
			isSeries: isSeries,
			currentVideoId: currentVideoId,
			explicitIds: explicitIds
		};
	}

	function baseLang( code ) {
		return String( code || '' ).toLowerCase().split( /[-_]/ )[ 0 ];
	}

	function ensureFallbackPlaylistStyles() {
		if ( ! PLAYLIST_BADGE_ENABLED || document.getElementById( 'mce-yt-playlist-styles' ) || ! document.head ) {
			return;
		}
		var style = document.createElement( 'style' );
		style.id = 'mce-yt-playlist-styles';
		style.type = 'text/css';
		style.textContent =
			'.mce-yt-frame-wrap{position:relative;display:block;width:100%;max-width:100%;line-height:0;vertical-align:top;}' +
			'.mce-yt-frame-wrap>iframe{display:block;max-width:100%;}' +
			'.wp-block-embed__wrapper,.video-container,.responsive-embed,.embed-responsive,.fluid-width-video-wrapper,.ast-oembed-container,.nv-iframe-embed,.elementor-video,.embed-youtube{position:relative;}' +
			'.mce-yt-playlist-badge{display:block;position:absolute;top:12px;left:12px;z-index:1050;line-height:normal;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Oxygen-Sans,Ubuntu,Cantarell,sans-serif;pointer-events:none;}' +
			'.mce-yt-playlist-badge[hidden]{display:none !important;}' +
			'.mce-yt-playlist-toggle{appearance:none;pointer-events:auto;display:inline-flex;align-items:center;gap:5px;margin:0;padding:5px 7px;border-radius:6px;border:1px solid rgba(59,130,246,0.34);background:rgba(15,23,42,0.56);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);color:rgba(226,232,240,0.92);font-family:inherit;font-size:11px;line-height:1;font-weight:600;cursor:pointer;opacity:0.76;box-shadow:0 2px 6px rgba(2,6,23,0.28);transition:opacity 0.2s ease,background-color 0.15s ease,border-color 0.15s ease,transform 0.15s ease;}' +
			'.mce-yt-playlist-badge.is-playing:not(.is-open) .mce-yt-playlist-toggle{opacity:0.28;pointer-events:auto;}' +
			'.mce-yt-playlist-badge .mce-yt-playlist-toggle:hover,.mce-yt-playlist-badge .mce-yt-playlist-toggle:focus-visible,.mce-yt-playlist-badge.is-playing .mce-yt-playlist-toggle:hover,.mce-yt-playlist-badge.is-playing .mce-yt-playlist-toggle:focus-visible,.mce-yt-playlist-badge.is-open .mce-yt-playlist-toggle{opacity:0.96;background:rgba(23,37,84,0.9);border-color:rgba(96,165,250,0.75);color:#ffffff;outline:none;}' +
			'.mce-yt-playlist-badge__icon{color:#93c5fd;}' +
			'.mce-yt-playlist-badge__count{font-size:10.5px;font-weight:700;color:#bfdbfe;letter-spacing:0.01em;}' +
			'.mce-yt-playlist-badge__count[hidden]{display:none;}' +
			'.mce-yt-playlist-menu{display:block;pointer-events:auto;position:absolute;top:calc(100% + 6px);left:0;width:min(330px,84vw);background:rgba(15,23,42,0.96);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#f1f5f9;border:1px solid rgba(30,64,175,0.65);border-radius:8px;box-shadow:0 12px 28px rgba(2,6,23,0.55);overflow:hidden;z-index:100000;}' +
			'.mce-yt-playlist-menu[hidden]{display:none;}' +
			'.mce-yt-playlist-menu__header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;background:#172554;border-bottom:1px solid rgba(59,130,246,0.25);font-size:11.5px;font-weight:700;color:#dbeafe;}' +
			'.mce-yt-playlist-menu__nav{display:inline-flex;align-items:center;gap:4px;}' +
			'.mce-yt-playlist-navbtn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:3px;border:1px solid rgba(96,165,250,0.35);background:rgba(15,23,42,0.75);color:#dbeafe;border-radius:4px;padding:2px 7px;font-size:11px;font-weight:600;cursor:pointer;line-height:1.35;}' +
			'.mce-yt-playlist-navbtn:hover:not(:disabled){background:#1e3a8a;color:#ffffff;}' +
			'.mce-yt-playlist-navbtn:disabled{opacity:0.4;cursor:default;}' +
			'.mce-yt-playlist-navbtn.is-loading svg{animation:mce-yt-spin 0.8s linear infinite;}' +
			'@keyframes mce-yt-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}' +
			'.mce-yt-playlist-menu__list{max-height:215px;overflow-y:auto;padding:4px;margin:0;list-style:none;}' +
			'.mce-yt-playlist-item{width:100%;display:flex;align-items:center;gap:8px;padding:5px 7px;margin:0;border:0;border-radius:5px;background:transparent;color:#e2e8f0;text-align:left;cursor:pointer;font-family:inherit;font-size:12px;line-height:1.3;transition:background-color 0.12s ease;}' +
			'.mce-yt-playlist-item:hover,.mce-yt-playlist-item:focus-visible{background:rgba(30,58,138,0.52);color:#ffffff;outline:none;}' +
			'.mce-yt-playlist-item.is-active{background:rgba(29,78,216,0.38);box-shadow:inset 2px 0 0 #60a5fa;color:#ffffff;font-weight:600;}' +
			'.mce-yt-playlist-item__idx{flex:0 0 20px;font-size:11px;font-weight:700;color:#93c5fd;text-align:center;}' +
			'.mce-yt-playlist-item__thumb{flex:0 0 44px;width:44px;height:25px;object-fit:cover;border-radius:3px;background:#1e293b;}' +
			'.mce-yt-playlist-item__title{flex:1 1 auto;min-width:0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word;}' +
			'.mce-yt-playlist-menu__status{padding:12px 14px;font-size:12px;color:#94a3b8;text-align:center;}' +
			'.mce-yt-playlist-retry{appearance:none;display:inline-block;margin-top:8px;padding:4px 10px;border-radius:4px;border:1px solid rgba(96,165,250,0.45);background:rgba(30,58,138,0.55);color:#dbeafe;font-family:inherit;font-size:11px;font-weight:600;cursor:pointer;}' +
			'.mce-yt-playlist-retry:hover{background:#1d4ed8;color:#ffffff;}';
		document.head.appendChild( style );
	}

	function loadApi() {
		if ( apiState !== 0 ) {
			return;
		}
		apiState = 1;
		var finishApi = function () {
			if ( apiState === 2 ) {
				return;
			}
			apiState = 2;
			queue.splice( 0 ).forEach( attach );
		};
		var previous = window.onYouTubeIframeAPIReady;
		window.onYouTubeIframeAPIReady = function () {
			if ( typeof previous === 'function' ) {
				try { previous(); } catch ( e ) {}
			}
			finishApi();
		};
		if ( window.YT && window.YT.Player ) {
			window.onYouTubeIframeAPIReady();
			return;
		}
		var s = document.createElement( 'script' );
		s.src = 'https://www.youtube.com/iframe_api';
		s.async = true;
		document.head.appendChild( s );
		// Fallback se un altro plugin sovrascrive window.onYouTubeIframeAPIReady.
		var apiPoll = window.setInterval( function () {
			if ( apiState === 2 ) {
				window.clearInterval( apiPoll );
				return;
			}
			if ( window.YT && window.YT.Player ) {
				window.clearInterval( apiPoll );
				finishApi();
			}
		}, 200 );
		window.setTimeout( function () {
			window.clearInterval( apiPoll );
		}, 15000 );
	}

	function postRawCommand( iframeEl, func, args ) {
		try {
			if ( iframeEl && iframeEl.contentWindow ) {
				iframeEl.contentWindow.postMessage( JSON.stringify( { event: 'command', func: func, args: args } ), '*' );
			}
		} catch ( e ) {}
	}

	function command( player, iframeEl, func, args ) {
		var called = false;
		try {
			if ( player && typeof player[ func ] === 'function' ) {
				player[ func ].apply( player, args );
				called = true;
			}
		} catch ( e ) {}
		var frame = iframeEl || ( player && typeof player.getIframe === 'function' ? player.getIframe() : null );
		if ( frame && ( ! called || func === 'setOption' || func === 'unloadModule' || func === 'loadModule' || func === 'playVideoAt' ) ) {
			postRawCommand( frame, func, args );
		}
	}

	function sendListeningHandshake( iframeEl, listenerId ) {
		try {
			if ( iframeEl && iframeEl.contentWindow ) {
				iframeEl.contentWindow.postMessage(
					JSON.stringify( { event: 'listening', id: listenerId || 1, channel: 'widget' } ),
					'*'
				);
			}
		} catch ( e ) {}
	}

	function getPlayerOption( player, ctx, ns, key ) {
		var val;
		try {
			if ( player && typeof player.getOption === 'function' ) {
				val = player.getOption( ns, key );
			}
		} catch ( e ) {}
		if ( val !== undefined && val !== null && ( ! Array.isArray( val ) || val.length > 0 ) ) {
			return val;
		}
		if ( ctx && ctx.apiInfo && ctx.apiInfo[ ns ] && ctx.apiInfo[ ns ][ key ] !== undefined ) {
			return ctx.apiInfo[ ns ][ key ];
		}
		return val;
	}

	function currentTranslation( player, ctx ) {
		try {
			var t = getPlayerOption( player, ctx, 'captions', 'track' );
			if ( t && t.translationLanguage ) {
				return t.translationLanguage.languageCode || t.translationLanguage;
			}
		} catch ( e ) {}
		return '';
	}

	function applyCaptions( player, ctx ) {
		if ( ctx.done ) {
			return;
		}
		try {
			if ( player && typeof player.getPlayerState === 'function' ) {
				var ps = player.getPlayerState();
				if ( ps === 1 || ps === 3 ) {
					ctx.playing = true;
				}
			}
		} catch ( e ) {}

		if ( ctx.playing && ctx.tries >= MAX_TRIES ) {
			return;
		}

		command( player, ctx.el, 'loadModule', [ 'captions' ] );

		var list = getPlayerOption( player, ctx, 'captions', 'tracklist' );

		if ( ! list || ! list.length ) {
			if ( ctx.playing && ! ctx.captionRetryTimer && ctx.tries < MAX_TRIES ) {
				ctx.tries++;
				ctx.captionRetryTimer = window.setTimeout( function () {
					ctx.captionRetryTimer = 0;
					if ( ! ctx.done ) {
						applyCaptions( ctx.player || player, ctx );
					}
				}, 700 );
			}
			return;
		}

		ctx.tries++;
		if ( ctx.captionRetryTimer ) {
			window.clearTimeout( ctx.captionRetryTimer );
			ctx.captionRetryTimer = 0;
		}

		var i, native = null;
		for ( i = 0; i < list.length; i++ ) {
			if ( baseLang( list[ i ].languageCode ) === baseLang( ctx.lang ) ) {
				native = list[ i ];
				break;
			}
		}
		if ( native ) {
			lastCaptionActivationAt = Date.now();
			command( player, ctx.el, 'setOption', [ 'captions', 'track', { languageCode: native.languageCode } ] );
			ctx.done = true;
			return;
		}

		var target = { languageCode: ctx.lang, languageName: ctx.lang };
		try {
			var langs = getPlayerOption( player, ctx, 'captions', 'translationLanguages' ) || [];
			for ( i = 0; i < langs.length; i++ ) {
				if ( baseLang( langs[ i ].languageCode ) === baseLang( ctx.lang ) ) {
					target = langs[ i ];
					break;
				}
			}
		} catch ( e ) {}

		ctx.done = true;
		lastCaptionActivationAt = Date.now();
		var base = list[ 0 ];
		command( player, ctx.el, 'setOption', [ 'captions', 'track', { languageCode: base.languageCode, translationLanguage: target } ] );

		window.setTimeout( function () {
			if ( baseLang( currentTranslation( player, ctx ) ) === baseLang( ctx.lang ) ) {
				return;
			}
			lastCaptionActivationAt = Date.now();
			command( player, ctx.el, 'setOption', [ 'captions', 'track', { languageCode: base.languageCode, translationLanguage: target } ] );
			command( player, ctx.el, 'setOption', [ 'captions', 'translationLanguage', target ] );
		}, 1500 );
	}

	function executeDisableCaptions( player, iframeEl ) {
		command( player, iframeEl, 'setOption', [ 'captions', 'track', {} ] );
		command( player, iframeEl, 'setOption', [ 'cc', 'track', {} ] );
		command( player, iframeEl, 'unloadModule', [ 'captions' ] );
		command( player, iframeEl, 'unloadModule', [ 'cc' ] );
	}

	/**
	 * Disattiva eventuali sottotitoli ereditati dal localStorage/cookie globale di YouTube
	 * finché il player è nella finestra iniziale di caricamento/avvio (~3.6s dall'inizio riproduzione),
	 * oppure se nel frattempo un altro video della pagina con `cc_lang_pref` ha appena riattivato
	 * i sottotitoli globali di YouTube.
	 */
	function suppressStickyCaptions( player, ctx, fromPlaying ) {
		if ( lastCaptionActivationAt > ( ctx.lastSuppressedAt || 0 ) ) {
			ctx.suppressWindowClosed = false;
			ctx.playSuppressStarted = false;
		}
		if ( ctx.suppressWindowClosed ) {
			return;
		}
		ctx.lastSuppressedAt = Date.now();
		if ( fromPlaying && ! ctx.playSuppressStarted ) {
			ctx.playSuppressStarted = true;
			[ 150, 500, 1000, 1800, 2600, 3400 ].forEach( function ( delay ) {
				window.setTimeout( function () {
					if ( ! ctx.suppressWindowClosed ) {
						ctx.lastSuppressedAt = Date.now();
						executeDisableCaptions( player, ctx.el );
					}
				}, delay );
			} );
			window.setTimeout( function () {
				ctx.suppressWindowClosed = true;
			}, 3600 );
		}
		executeDisableCaptions( player, ctx.el );
	}

	function findContainerForOverlay( iframe ) {
		var cur = iframe;
		while ( cur && cur.parentElement && cur.parentElement !== document.body && cur.parentElement !== document.documentElement ) {
			var p = cur.parentElement;
			var cls = ( typeof p.className === 'string' ) ? p.className : '';
			if ( /\b(video-consent-wrapper|cmplz-video)\b/i.test( cls ) ) {
				cur = p;
				continue;
			}
			if ( /\b(mce-yt-frame-wrap|wp-block-embed__wrapper|video-container|responsive-embed|embed-responsive|fluid-width-video-wrapper|ast-oembed-container|nv-iframe-embed|elementor-video|embed-youtube)\b/i.test( cls ) ) {
				return p;
			}
			try {
				var cs = window.getComputedStyle( p );
				if ( cs && cs.position === 'relative' && parseFloat( cs.paddingBottom ) > 40 && parseFloat( cs.height ) < 40 ) {
					return p;
				}
			} catch ( e ) {}
			cur = p;
			if ( p.tagName === 'P' || p.tagName === 'DIV' ) {
				break;
			}
		}
		return iframe.parentElement || document.body;
	}

	function createPlaylistBadgeDom() {
		var label = IS_ITALIAN ? 'Playlist YouTube — mostra video' : 'YouTube Playlist — show videos';
		var menuLabel = IS_ITALIAN ? 'Video nella playlist' : 'Videos in playlist';

		var badge = document.createElement( 'span' );
		badge.className = 'mce-yt-playlist-badge';
		badge.setAttribute( 'data-mce-yt-playlist-badge', '1' );

		var btn = document.createElement( 'button' );
		btn.type = 'button';
		btn.className = 'mce-yt-playlist-toggle';
		btn.setAttribute( 'aria-label', label );
		btn.setAttribute( 'title', label );
		btn.setAttribute( 'aria-expanded', 'false' );
		btn.setAttribute( 'aria-haspopup', 'menu' );
		btn.innerHTML =
			'<svg class="mce-yt-playlist-badge__icon" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" style="flex:0 0 auto;display:block;"><path d="M4 6h12v2H4V6zm0 4h12v2H4v-2zm0 4h8v2H4v-2zm10 0v6l5-3-5-3z"/></svg>' +
			'<span class="mce-yt-playlist-badge__count" hidden></span>';

		var menu = document.createElement( 'span' );
		menu.className = 'mce-yt-playlist-menu';
		menu.setAttribute( 'role', 'menu' );
		menu.setAttribute( 'aria-label', menuLabel );
		menu.hidden = true;

		badge.appendChild( btn );
		badge.appendChild( menu );
		return badge;
	}

	function alignBadgeToIframe( badge, iframe, container ) {
		if ( ! badge || ! iframe || ! container ) {
			return;
		}
		try {
			var cs = window.getComputedStyle( container );
			if ( cs && cs.position === 'static' ) {
				container.style.position = 'relative';
			}
		} catch ( e ) {}

		var cRect = container.getBoundingClientRect();
		var fRect = iframe.getBoundingClientRect();
		if ( fRect.width > 0 && fRect.height > 0 && cRect.width > 0 && cRect.height > 0 ) {
			var leftOffset = Math.max( 0, Math.round( fRect.left - cRect.left ) ) + 12;
			var topOffset = Math.max( 0, Math.round( fRect.top - cRect.top ) ) + 12;
			badge.style.left = leftOffset + 'px';
			badge.style.top = topOffset + 'px';
			badge.style.bottom = 'auto';
		}
	}

	function isConsentBlocked( el ) {
		if ( ! el ) {
			return true;
		}
		var activeSrc = el.getAttribute( 'src' ) || '';
		if ( ! isYoutubeEmbed( activeSrc ) ) {
			return true;
		}
		if ( el.closest && el.closest( '.video-consent-wrapper, .cmplz-blocked-content-container, .cmplz-placeholder-element, .cmplz-video' ) ) {
			return true;
		}
		return false;
	}

	function hideExistingBadgeForIframe( iframe ) {
		if ( ! iframe ) {
			return;
		}
		var container = findContainerForOverlay( iframe );
		var candidates = [];
		if ( container && container.querySelector ) {
			var inside = container.querySelector( ':scope > [data-mce-yt-playlist-badge="1"]' );
			if ( inside ) {
				candidates.push( inside );
			}
		}
		if ( iframe.previousElementSibling && iframe.previousElementSibling.getAttribute && iframe.previousElementSibling.getAttribute( 'data-mce-yt-playlist-badge' ) === '1' ) {
			candidates.push( iframe.previousElementSibling );
		}
		if ( container && container.previousElementSibling && container.previousElementSibling.getAttribute && container.previousElementSibling.getAttribute( 'data-mce-yt-playlist-badge' ) === '1' ) {
			candidates.push( container.previousElementSibling );
		}
		candidates.forEach( function ( b ) {
			b.hidden = true;
		} );
	}

	function ensureBadgeElement( iframe ) {
		var container = findContainerForOverlay( iframe );
		var badge = null;

		var existingInContainer = container.querySelector ? container.querySelector( ':scope > [data-mce-yt-playlist-badge="1"]' ) : null;
		if ( existingInContainer ) {
			badge = existingInContainer;
		} else {
			var prev = iframe.previousElementSibling;
			if ( prev && prev.getAttribute && prev.getAttribute( 'data-mce-yt-playlist-badge' ) === '1' ) {
				badge = prev;
			} else if ( container.parentElement ) {
				var outerPrev = container.previousElementSibling;
				if ( outerPrev && outerPrev.getAttribute && outerPrev.getAttribute( 'data-mce-yt-playlist-badge' ) === '1' ) {
					container.insertBefore( outerPrev, iframe );
					badge = outerPrev;
				}
			}
		}

		if ( ! badge ) {
			badge = createPlaylistBadgeDom();
			if ( iframe.parentElement === container ) {
				container.insertBefore( badge, iframe );
			} else {
				container.appendChild( badge );
			}
		} else if ( badge.tagName !== 'SPAN' || ! badge.querySelector( '.mce-yt-playlist-toggle' ) || badge.querySelector( '.mce-yt-playlist-badge__title' ) ) {
			var upgraded = createPlaylistBadgeDom();
			badge.parentNode.replaceChild( upgraded, badge );
			badge = upgraded;
		}

		badge.hidden = false;
		alignBadgeToIframe( badge, iframe, container );
		return { badge: badge, container: container };
	}

	function buildVideoSwitchUrl( oldSrc, videoId, listId, index ) {
		var isNoCookie = isNocookieEmbed( oldSrc );
		var host = isNoCookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';
		var base = host + '/embed/' + videoId;
		var params = [];
		var qIdx = oldSrc.indexOf( '?' );
		var existing = qIdx !== -1 ? oldSrc.slice( qIdx + 1 ).split( '#' )[ 0 ] : '';

		var keepMap = {};
		if ( existing ) {
			existing.split( '&' ).forEach( function ( pair ) {
				var cleanPair = pair.replace( /^(?:amp;|#038;)/i, '' );
				var eq = cleanPair.indexOf( '=' );
				if ( eq !== -1 ) {
					var k = cleanPair.slice( 0, eq );
					var v = cleanPair.slice( eq + 1 );
					if ( k && k !== 'index' && k !== 'autoplay' && k !== 'list' ) {
						keepMap[ k ] = v;
					}
				}
			} );
		}

		if ( listId ) {
			params.push( 'list=' + encodeURIComponent( listId ) );
		}
		if ( typeof index === 'number' && index >= 0 ) {
			params.push( 'index=' + String( index ) );
		}
		keepMap.enablejsapi = '1';
		keepMap.autoplay = '1';

		Object.keys( keepMap ).forEach( function ( k ) {
			params.push( encodeURIComponent( k ) + '=' + keepMap[ k ] );
		} );

		return base + '?' + params.join( '&' );
	}

	function setupPlaylistController( iframe, playlistInfo ) {
		if ( ! PLAYLIST_BADGE_ENABLED ) {
			return null;
		}
		ensureFallbackPlaylistStyles();

		var ui = ensureBadgeElement( iframe );
		if ( ! ui || ! ui.badge ) {
			return null;
		}

		var badge = ui.badge;
		var container = ui.container;
		var toggleBtn = badge.querySelector( '.mce-yt-playlist-toggle' );
		var countEl = badge.querySelector( '.mce-yt-playlist-badge__count' );
		var menuEl = badge.querySelector( '.mce-yt-playlist-menu' );

		// Il badge può arrivare già renderizzato dal server (e dalla page cache) nella lingua del sito:
		// riallinea le etichette alla lingua effettiva del visitatore.
		var badgeLabel = IS_ITALIAN ? 'Playlist YouTube — mostra video' : 'YouTube Playlist — show videos';
		var badgeMenuLabel = IS_ITALIAN ? 'Video nella playlist' : 'Videos in playlist';
		if ( toggleBtn ) {
			toggleBtn.setAttribute( 'aria-label', badgeLabel );
			toggleBtn.setAttribute( 'title', badgeLabel );
		}
		if ( menuEl ) {
			menuEl.setAttribute( 'aria-label', badgeMenuLabel );
		}

		var state = {
			iframe: iframe,
			container: container,
			badge: badge,
			toggleBtn: toggleBtn,
			countEl: countEl,
			menuEl: menuEl,
			listId: playlistInfo.listId || '',
			explicitIds: playlistInfo.explicitIds || [],
			currentVideoId: playlistInfo.currentVideoId || '',
			player: null,
			items: [], // [ { id, title } ]
			currentIndex: -1,
			gotPlaylistFromInfo: false,
			lastRenderKey: '',
			isOpen: false,
			fetching: false,
			fetchedListFor: ''
		};

		if ( state.listId && listItemsCache[ state.listId ] && listItemsCache[ state.listId ].length ) {
			state.items = listItemsCache[ state.listId ].map( function ( it ) {
				return { id: it.id, title: titleCache[ it.id ] || it.title || '' };
			} );
		} else if ( state.explicitIds.length ) {
			state.items = state.explicitIds.map( function ( id ) {
				return { id: id, title: titleCache[ id ] || '' };
			} );
		}

		if ( state.currentVideoId && state.items.length ) {
			for ( var ci = 0; ci < state.items.length; ci++ ) {
				if ( state.items[ ci ].id === state.currentVideoId ) {
					state.currentIndex = ci;
					break;
				}
			}
		}

		function updateCountBadge() {
			if ( ! state.countEl ) {
				return;
			}
			var total = state.items.length;
			if ( ! total ) {
				state.countEl.hidden = true;
				return;
			}
			var pos = state.currentIndex >= 0 ? ( state.currentIndex + 1 ) : 1;
			state.countEl.textContent = pos + '/' + total;
			state.countEl.hidden = false;
		}

		function syncFromPlayer() {
			var p = state.player;
			if ( ! p ) {
				return;
			}
			var playerListChanged = false;
			var visualChanged = false;
			try {
				if ( typeof p.getPlaylist === 'function' ) {
					var pl = p.getPlaylist();
					if ( Array.isArray( pl ) && pl.length ) {
						state.gotPlaylistFromInfo = true;
						if ( state.items.length !== pl.length ) {
							playerListChanged = true;
						} else {
							for ( var pi = 0; pi < pl.length; pi++ ) {
								if ( ! state.items[ pi ] || state.items[ pi ].id !== pl[ pi ] ) {
									playerListChanged = true;
									break;
								}
							}
						}
						if ( playerListChanged ) {
							visualChanged = true;
							state.items = pl.map( function ( vid ) {
								return { id: vid, title: titleCache[ vid ] || '' };
							} );
						}
					}
				}
				if ( typeof p.getPlaylistIndex === 'function' ) {
					var idx = p.getPlaylistIndex();
					if ( typeof idx === 'number' && idx >= 0 && idx !== state.currentIndex ) {
						state.currentIndex = idx;
						visualChanged = true;
					}
				}
				if ( typeof p.getVideoData === 'function' ) {
					var vd = p.getVideoData();
					if ( vd && vd.video_id && vd.title && titleCache[ vd.video_id ] !== vd.title ) {
						titleCache[ vd.video_id ] = vd.title;
						visualChanged = true;
						state.items.forEach( function ( it ) {
							if ( it.id === vd.video_id ) {
								it.title = vd.title;
							}
						} );
					}
				}
			} catch ( e ) {}
			if ( visualChanged ) {
				updateCountBadge();
				if ( state.isOpen ) {
					renderMenu();
					if ( playerListChanged ) {
						fetchMetadata( false );
					}
				}
			}
		}

		function selectVideoAt( index ) {
			if ( index < 0 || index >= state.items.length ) {
				return;
			}
			var targetItem = state.items[ index ];
			var switchedViaApi = false;

			if ( state.player || state.gotPlaylistFromInfo ) {
				try {
					var pl = ( state.player && typeof state.player.getPlaylist === 'function' ) ? state.player.getPlaylist() : null;
					if ( ( Array.isArray( pl ) && pl.length > index ) || ( state.gotPlaylistFromInfo && state.items.length > index ) ) {
						command( state.player, state.iframe, 'playVideoAt', [ index ] );
						switchedViaApi = true;
					} else if ( state.listId && state.player && typeof state.player.loadPlaylist === 'function' ) {
						state.player.loadPlaylist( {
							list: state.listId,
							listType: 'playlist',
							index: index
						} );
						switchedViaApi = true;
					}
				} catch ( e ) {}
			}

			if ( ! switchedViaApi && targetItem && targetItem.id ) {
				var curSrc = getFrameSrc( state.iframe );
				var newSrc = buildVideoSwitchUrl( curSrc, targetItem.id, state.listId, index );
				state.iframe.addEventListener( 'load', function () {
					state.iframe.removeAttribute( 'data-mce-yt-src' );
					scheduleScan();
				}, { once: true } );
				state.iframe.setAttribute( 'src', newSrc );
			}

			state.currentIndex = index;
			updateCountBadge();
			closeMenu();
		}

		function getMissingTitleIds( limit ) {
			var missing = [];
			state.items.forEach( function ( it ) {
				if ( it.id && ! titleCache[ it.id ] && missing.length < ( limit || 15 ) ) {
					missing.push( it.id );
				}
			} );
			return missing;
		}

		function fetchMetadata( forceList, forceRefresh ) {
			if ( ( ! AJAX_URL && ! REST_URL ) || state.fetching ) {
				return;
			}

			var needList = !! state.listId && ( forceList || forceRefresh || state.fetchedListFor !== state.listId || state.items.length === 0 );
			var missingIds = getMissingTitleIds( 15 );

			if ( ! needList && missingIds.length === 0 && ! forceRefresh ) {
				return;
			}

			state.fetching = true;
			if ( state.isOpen ) {
				renderMenu();
			}
			var qs = [];
			if ( state.listId && needList ) {
				qs.push( 'list=' + encodeURIComponent( state.listId ) );
				if ( state.currentVideoId ) {
					qs.push( 'v=' + encodeURIComponent( state.currentVideoId ) );
				}
			}
			if ( missingIds.length ) {
				qs.push( 'ids=' + encodeURIComponent( missingIds.join( ',' ) ) );
			}
			if ( forceRefresh ) {
				qs.push( 'refresh=1' );
			}
			qs.push( 'lang=' + encodeURIComponent( LANG ) );
			var queryStr = qs.join( '&' );

			var requestEndpoint = function ( url ) {
				return fetch( url, { credentials: 'same-origin' } ).then( function ( res ) {
					return res.ok ? res.json() : Promise.reject( new Error( 'HTTP ' + res.status ) );
				} );
			};

			var primaryUrl = AJAX_URL
				? ( AJAX_URL + ( AJAX_URL.indexOf( '?' ) === -1 ? '?' : '&' ) + 'action=mce_yt_playlist&' + queryStr )
				: ( REST_URL + ( REST_URL.indexOf( '?' ) === -1 ? '?' : '&' ) + queryStr );
			var fallbackUrl = ( AJAX_URL && REST_URL )
				? ( REST_URL + ( REST_URL.indexOf( '?' ) === -1 ? '?' : '&' ) + queryStr )
				: '';

			requestEndpoint( primaryUrl )
				.catch( function () {
					return fallbackUrl ? requestEndpoint( fallbackUrl ) : null;
				} )
				.then( function ( data ) {
					state.fetching = false;
					if ( ! data ) {
						if ( state.isOpen ) {
							renderMenu();
						}
						return;
					}
					if ( Array.isArray( data.items ) && data.items.length && state.listId ) {
						state.fetchedListFor = state.listId;
					}
					if ( data.titles && typeof data.titles === 'object' ) {
						Object.keys( data.titles ).forEach( function ( vid ) {
							if ( data.titles[ vid ] ) {
								titleCache[ vid ] = data.titles[ vid ];
							}
						} );
					}
					if ( Array.isArray( data.items ) && data.items.length ) {
						if ( state.listId ) {
							listItemsCache[ state.listId ] = data.items;
						}
						data.items.forEach( function ( entry ) {
							if ( entry.id && entry.title ) {
								titleCache[ entry.id ] = entry.title;
							}
						} );
						// Popola l'elenco se il player IFrame API non ha ancora restituito i video.
						if ( ! state.items.length || forceRefresh ) {
							state.items = data.items.map( function ( entry ) {
								return { id: entry.id, title: titleCache[ entry.id ] || entry.title || '' };
							} );
							if ( state.currentIndex === -1 && state.currentVideoId ) {
								for ( var k = 0; k < state.items.length; k++ ) {
									if ( state.items[ k ].id === state.currentVideoId ) {
										state.currentIndex = k;
										break;
									}
								}
							}
						}
					}

					state.items.forEach( function ( it ) {
						if ( it.id && titleCache[ it.id ] ) {
							it.title = titleCache[ it.id ];
						}
					} );

					updateCountBadge();
					if ( state.isOpen ) {
						renderMenu();
					}

					// Se restano ancora altri video senza titolo (es. playlist lunga o Mix), carica il lotto successivo.
					var remaining = getMissingTitleIds( 15 );
					if ( remaining.length > 0 && remaining.join( ',' ) !== missingIds.join( ',' ) && ( state.isOpen || missingIds.length === 0 ) ) {
						window.setTimeout( function () {
							fetchMetadata( false, false );
						}, 60 );
					}
				} )
				.catch( function () {
					state.fetching = false;
					if ( state.isOpen ) {
						renderMenu();
					}
				} );
		}

		function refreshList() {
			if ( state.fetching ) {
				return;
			}
			if ( state.listId ) {
				delete listItemsCache[ state.listId ];
				state.fetchedListFor = '';
			}
			state.items.forEach( function ( it ) {
				if ( it.id ) {
					delete titleCache[ it.id ];
					it.title = '';
				}
			} );
			syncFromPlayer();
			fetchMetadata( true, true );
		}

		function renderMenu() {
			var el = state.menuEl;

			// Adatta l'altezza massima del menu all'altezza effettiva del video per non tagliarlo mai.
			var frameHeight = state.iframe ? state.iframe.clientHeight : 0;
			var listMaxH = frameHeight > 140 ? Math.min( 260, Math.max( 110, frameHeight - 92 ) ) : 210;

			var renderKey = [
				state.fetching ? '1' : '0',
				String( state.currentIndex ),
				String( listMaxH ),
				state.items.map( function ( it ) {
					return ( it.id || '' ) + ':' + ( it.title || titleCache[ it.id ] || '' );
				} ).join( '|' )
			].join( '||' );

			if ( state.lastRenderKey === renderKey && el.firstChild ) {
				return;
			}
			state.lastRenderKey = renderKey;

			var prevList = el.querySelector( '.mce-yt-playlist-menu__list' );
			var prevScrollTop = prevList ? prevList.scrollTop : 0;

			el.innerHTML = '';

			var header = document.createElement( 'div' );
			header.className = 'mce-yt-playlist-menu__header';

			var titleSpan = document.createElement( 'span' );
			var total = state.items.length;
			titleSpan.textContent = IS_ITALIAN
				? ( total ? 'Playlist (' + total + ' video)' : 'Playlist YouTube' )
				: ( total ? 'Playlist (' + total + ' videos)' : 'YouTube Playlist' );
			header.appendChild( titleSpan );

			var nav = document.createElement( 'div' );
			nav.className = 'mce-yt-playlist-menu__nav';

			var refreshBtn = document.createElement( 'button' );
			refreshBtn.type = 'button';
			refreshBtn.className = 'mce-yt-playlist-navbtn' + ( state.fetching ? ' is-loading' : '' );
			var refreshLabel = IS_ITALIAN ? 'Ricarica lista video' : 'Reload video list';
			refreshBtn.setAttribute( 'aria-label', refreshLabel );
			refreshBtn.setAttribute( 'title', refreshLabel );
			refreshBtn.disabled = !! state.fetching;
			refreshBtn.innerHTML = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="display:block;"><path d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>';
			refreshBtn.addEventListener( 'click', function ( ev ) {
				ev.stopPropagation();
				refreshList();
			} );

			var prevBtn = document.createElement( 'button' );
			prevBtn.type = 'button';
			prevBtn.className = 'mce-yt-playlist-navbtn';
			prevBtn.textContent = IS_ITALIAN ? '‹ Prec' : '‹ Prev';
			prevBtn.setAttribute( 'aria-label', IS_ITALIAN ? 'Video precedente' : 'Previous video' );
			prevBtn.setAttribute( 'title', IS_ITALIAN ? 'Video precedente' : 'Previous video' );
			prevBtn.disabled = state.currentIndex <= 0;
			prevBtn.addEventListener( 'click', function ( ev ) {
				ev.stopPropagation();
				if ( state.currentIndex > 0 ) {
					selectVideoAt( state.currentIndex - 1 );
				} else if ( state.player && typeof state.player.previousVideo === 'function' ) {
					state.player.previousVideo();
					closeMenu();
				}
			} );

			var nextBtn = document.createElement( 'button' );
			nextBtn.type = 'button';
			nextBtn.className = 'mce-yt-playlist-navbtn';
			nextBtn.textContent = IS_ITALIAN ? 'Succ ›' : 'Next ›';
			nextBtn.setAttribute( 'aria-label', IS_ITALIAN ? 'Video successivo' : 'Next video' );
			nextBtn.setAttribute( 'title', IS_ITALIAN ? 'Video successivo' : 'Next video' );
			nextBtn.disabled = total > 0 && state.currentIndex >= total - 1;
			nextBtn.addEventListener( 'click', function ( ev ) {
				ev.stopPropagation();
				if ( total > 0 && state.currentIndex + 1 < total ) {
					selectVideoAt( state.currentIndex + 1 );
				} else if ( state.player && typeof state.player.nextVideo === 'function' ) {
					state.player.nextVideo();
					closeMenu();
				}
			} );

			nav.appendChild( refreshBtn );
			nav.appendChild( prevBtn );
			nav.appendChild( nextBtn );
			header.appendChild( nav );
			el.appendChild( header );

			if ( ! total ) {
				var status = document.createElement( 'div' );
				status.className = 'mce-yt-playlist-menu__status';
				var msgNode = document.createElement( 'div' );
				msgNode.textContent = state.fetching
					? ( IS_ITALIAN ? 'Caricamento video della playlist...' : 'Loading playlist videos...' )
					: ( IS_ITALIAN ? 'Impossibile leggere i video di questa playlist prima della riproduzione.' : 'Unable to load playlist videos before playback.' );
				status.appendChild( msgNode );
				if ( ! state.fetching ) {
					var retryBtn = document.createElement( 'button' );
					retryBtn.type = 'button';
					retryBtn.className = 'mce-yt-playlist-retry';
					retryBtn.textContent = IS_ITALIAN ? 'Riprova' : 'Retry';
					retryBtn.addEventListener( 'click', function ( ev ) {
						ev.stopPropagation();
						refreshList();
					} );
					status.appendChild( retryBtn );
				}
				el.appendChild( status );
				return;
			}

			var list = document.createElement( 'div' );
			list.className = 'mce-yt-playlist-menu__list';
			list.style.maxHeight = listMaxH + 'px';

			state.items.forEach( function ( item, idx ) {
				var row = document.createElement( 'button' );
				row.type = 'button';
				row.className = 'mce-yt-playlist-item' + ( idx === state.currentIndex ? ' is-active' : '' );
				row.setAttribute( 'role', 'menuitem' );

				var num = document.createElement( 'span' );
				num.className = 'mce-yt-playlist-item__idx';
				num.textContent = String( idx + 1 );

				var thumb = document.createElement( 'img' );
				thumb.className = 'mce-yt-playlist-item__thumb';
				thumb.src = 'https://i.ytimg.com/vi/' + encodeURIComponent( item.id ) + '/default.jpg';
				thumb.alt = '';
				thumb.loading = 'lazy';

				var label = document.createElement( 'span' );
				label.className = 'mce-yt-playlist-item__title';
				label.textContent = item.title || titleCache[ item.id ] || ( 'Video ' + ( idx + 1 ) );

				row.appendChild( num );
				row.appendChild( thumb );
				row.appendChild( label );

				row.addEventListener( 'click', function ( ev ) {
					ev.stopPropagation();
					selectVideoAt( idx );
				} );

				list.appendChild( row );
			} );

			el.appendChild( list );
			if ( prevScrollTop > 0 ) {
				list.scrollTop = prevScrollTop;
			}
		}

		function closeMenu() {
			state.isOpen = false;
			state.badge.classList.remove( 'is-open' );
			if ( state.toggleBtn ) {
				state.toggleBtn.setAttribute( 'aria-expanded', 'false' );
			}
			if ( state.menuEl ) {
				state.menuEl.hidden = true;
			}
		}

		function openMenu() {
			playlistStates.forEach( function ( other ) {
				if ( other !== state ) {
					other.closeMenu();
				}
			} );
			alignBadgeToIframe( state.badge, state.iframe, state.container );
			state.isOpen = true;
			state.badge.classList.add( 'is-open' );
			if ( state.toggleBtn ) {
				state.toggleBtn.setAttribute( 'aria-expanded', 'true' );
			}
			syncFromPlayer();
			renderMenu();
			if ( state.menuEl ) {
				state.menuEl.hidden = false;
			}
			fetchMetadata( state.items.length === 0 || state.fetchedListFor !== state.listId, false );
		}

		function setPlayingVisualState( isPlaying ) {
			state.badge.classList.toggle( 'is-playing', !! isPlaying );
		}

		function syncFromInfo( info ) {
			if ( ! info || typeof info !== 'object' ) {
				return;
			}
			var changed = false;
			var visualChanged = false;
			if ( Array.isArray( info.playlist ) && info.playlist.length ) {
				state.gotPlaylistFromInfo = true;
				if ( state.items.length !== info.playlist.length ) {
					changed = true;
				} else {
					for ( var ii = 0; ii < info.playlist.length; ii++ ) {
						if ( ! state.items[ ii ] || state.items[ ii ].id !== info.playlist[ ii ] ) {
							changed = true;
							break;
						}
					}
				}
				if ( changed ) {
					visualChanged = true;
					state.items = info.playlist.map( function ( vid ) {
						return { id: vid, title: titleCache[ vid ] || '' };
					} );
				}
			}
			if ( typeof info.playlistIndex === 'number' && info.playlistIndex >= 0 && info.playlistIndex !== state.currentIndex ) {
				state.currentIndex = info.playlistIndex;
				visualChanged = true;
			}
			if ( info.videoData && info.videoData.video_id && info.videoData.title && titleCache[ info.videoData.video_id ] !== info.videoData.title ) {
				titleCache[ info.videoData.video_id ] = info.videoData.title;
				visualChanged = true;
				state.items.forEach( function ( it ) {
					if ( it.id === info.videoData.video_id ) {
						it.title = info.videoData.title;
					}
				} );
			}
			if ( visualChanged ) {
				updateCountBadge();
				if ( state.isOpen ) {
					renderMenu();
				}
			}
			if ( changed && getMissingTitleIds( 1 ).length ) {
				fetchMetadata( false, false );
			}
		}

		if ( toggleBtn ) {
			toggleBtn.addEventListener( 'click', function ( ev ) {
				ev.preventDefault();
				ev.stopPropagation();
				if ( state.isOpen ) {
					closeMenu();
				} else {
					openMenu();
				}
			} );
			toggleBtn.addEventListener( 'mouseenter', function () {
				fetchMetadata( false );
			}, { once: true } );
		}

		if ( 'ResizeObserver' in window ) {
			try {
				var ro = new ResizeObserver( function () {
					alignBadgeToIframe( state.badge, state.iframe, state.container );
				} );
				ro.observe( container );
				ro.observe( state.iframe );
			} catch ( e ) {}
		} else {
			window.addEventListener( 'resize', function () {
				alignBadgeToIframe( state.badge, state.iframe, state.container );
			} );
		}

		state.closeMenu = closeMenu;
		state.syncFromPlayer = syncFromPlayer;
		state.syncFromInfo = syncFromInfo;
		state.setPlayingVisualState = setPlayingVisualState;
		state.fetchMetadata = fetchMetadata;
		playlistStates.push( state );
		updateCountBadge();

		// Pre-carica i metadati della playlist in background (usa la cache transient lato server).
		window.setTimeout( function () {
			fetchMetadata( false );
		}, 250 );

		return state;
	}

	function upsertContext( ctx ) {
		for ( var i = activeContexts.length - 1; i >= 0; i-- ) {
			if ( activeContexts[ i ].el === ctx.el ) {
				activeContexts.splice( i, 1 );
			}
		}
		activeContexts.push( ctx );
	}

	function findContextByWindow( win ) {
		if ( ! win ) {
			return null;
		}
		for ( var i = activeContexts.length - 1; i >= 0; i-- ) {
			if ( activeContexts[ i ].el && activeContexts[ i ].el.contentWindow === win ) {
				return activeContexts[ i ];
			}
		}
		return null;
	}

	function handleYoutubePostMessage( evt ) {
		if ( ! evt || ! evt.data ) {
			return;
		}
		var orig = String( evt.origin || '' );
		if ( ! isYoutubeOrigin( orig ) ) {
			return;
		}
		var ctx = findContextByWindow( evt.source );
		if ( ! ctx ) {
			return;
		}
		var msg = evt.data;
		if ( typeof msg === 'string' ) {
			try {
				msg = JSON.parse( msg );
			} catch ( e ) {
				return;
			}
		}
		if ( ! msg || typeof msg !== 'object' ) {
			return;
		}

		if ( msg.event === 'onReady' || msg.event === 'initialDelivery' ) {
			ctx.readyFired = true;
			if ( CAPTIONS_ENABLED ) {
				if ( ctx.lang ) {
					applyCaptions( ctx.player, ctx );
				} else if ( ! ctx.forcedCaptions ) {
					suppressStickyCaptions( ctx.player, ctx, false );
				}
			}
			if ( ctx.playlistState ) {
				ctx.playlistState.syncFromPlayer();
			}
		} else if ( msg.event === 'onApiChange' ) {
			if ( CAPTIONS_ENABLED ) {
				if ( ctx.lang ) {
					applyCaptions( ctx.player, ctx );
				} else if ( ! ctx.forcedCaptions ) {
					suppressStickyCaptions( ctx.player, ctx, false );
				}
			}
			if ( ctx.playlistState ) {
				ctx.playlistState.syncFromPlayer();
			}
		} else if ( msg.event === 'apiInfoDelivery' && msg.info && typeof msg.info === 'object' ) {
			ctx.apiInfo = ctx.apiInfo || {};
			Object.keys( msg.info ).forEach( function ( k ) {
				ctx.apiInfo[ k ] = msg.info[ k ];
			} );
			if ( CAPTIONS_ENABLED && ctx.lang && ! ctx.done && msg.info.captions ) {
				applyCaptions( ctx.player, ctx );
			}
		} else if ( msg.event === 'infoDelivery' && msg.info ) {
			if ( msg.info.videoData && msg.info.videoData.video_id ) {
				if ( msg.info.videoData.title ) {
					titleCache[ msg.info.videoData.video_id ] = msg.info.videoData.title;
				}
				if ( ctx.el && ctx.el.getAttribute( 'data-pivp-popup' ) !== '1' && ( ctx.lang || ctx.forcedCaptions ) ) {
					sourceVideoPrefs[ msg.info.videoData.video_id ] = {
						lang: ctx.lang,
						forcedCaptions: ctx.forcedCaptions,
						hl: ctx.hl || '',
						disabled: false
					};
				}
			}
			if ( ctx.playlistState && typeof ctx.playlistState.syncFromInfo === 'function' ) {
				ctx.playlistState.syncFromInfo( msg.info );
			}
			if ( typeof msg.info.playerState === 'number' ) {
				ctx.readyFired = true;
				var pState = msg.info.playerState;
				var playingNow = ( pState === 1 || pState === 3 );
				if ( ctx.playlistState ) {
					ctx.playlistState.setPlayingVisualState( playingNow );
					ctx.playlistState.syncFromPlayer();
				}
				if ( pState === 1 && CAPTIONS_ENABLED ) {
					if ( ! ctx.playing ) {
						ctx.playing = true;
						if ( ! ctx.done ) {
							ctx.tries = 0;
						}
					}
					if ( ctx.lang ) {
						applyCaptions( ctx.player, ctx );
					} else if ( ! ctx.forcedCaptions ) {
						suppressStickyCaptions( ctx.player, ctx, true );
					}
				}
			}
		} else if ( msg.event === 'onStateChange' ) {
			ctx.readyFired = true;
			var stVal = msg.info;
			var isPl = ( stVal === 1 || stVal === 3 );
			if ( ctx.playlistState ) {
				ctx.playlistState.setPlayingVisualState( isPl );
				ctx.playlistState.syncFromPlayer();
			}
			if ( stVal === 1 && CAPTIONS_ENABLED ) {
				if ( ! ctx.playing ) {
					ctx.playing = true;
					if ( ! ctx.done ) {
						ctx.tries = 0;
					}
				}
				if ( ctx.lang ) {
					applyCaptions( ctx.player, ctx );
				} else if ( ! ctx.forcedCaptions ) {
					suppressStickyCaptions( ctx.player, ctx, true );
				}
			}
		}
	}

	function attach( item ) {
		var ctx = {
			el: item.el,
			lang: item.lang,
			forcedCaptions: item.forcedCaptions,
			hl: item.hl || '',
			playlistState: item.playlistState || null,
			player: null,
			apiInfo: {},
			listenerId: 'mce_yt_' + String( nextListenerId++ ),
			tries: 0,
			done: false,
			playing: false,
			captionRetryTimer: 0,
			readyFired: false,
			playSuppressStarted: false,
			suppressWindowClosed: false,
			lastSuppressedAt: 0
		};
		upsertContext( ctx );

		var playerHost = item.isNocookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';

		if ( ! item.el.getAttribute( 'data-mce-yt-loadbound' ) ) {
			item.el.setAttribute( 'data-mce-yt-loadbound', '1' );
			item.el.addEventListener( 'load', function () {
				var curCtx = findContextByWindow( item.el.contentWindow ) || ctx;
				sendListeningHandshake( item.el, curCtx.listenerId );
				if ( CAPTIONS_ENABLED && ! curCtx.lang && ! curCtx.forcedCaptions ) {
					suppressStickyCaptions( curCtx.player, curCtx, false );
				}
			} );
		}

		try {
			var existingPlayer = ( item.el.id && window.YT && typeof window.YT.get === 'function' )
				? window.YT.get( item.el.id )
				: null;

			var player = existingPlayer || new window.YT.Player( item.el, {
				host: playerHost,
				events: {
					onReady: function ( e ) {
						ctx.readyFired = true;
						if ( CAPTIONS_ENABLED ) {
							if ( ctx.lang ) {
								applyCaptions( e.target, ctx );
							} else if ( ! ctx.forcedCaptions ) {
								suppressStickyCaptions( e.target, ctx, false );
							}
						}
						if ( item.playlistState ) {
							item.playlistState.player = e.target;
							item.playlistState.syncFromPlayer();
							[ 400, 1200, 2500, 4500 ].forEach( function ( ms ) {
								window.setTimeout( item.playlistState.syncFromPlayer, ms );
							} );
						}
					},
					onApiChange: function ( e ) {
						if ( CAPTIONS_ENABLED ) {
							if ( ctx.lang ) {
								applyCaptions( e.target, ctx );
							} else if ( ! ctx.forcedCaptions ) {
								suppressStickyCaptions( e.target, ctx, false );
							}
						}
						if ( item.playlistState ) {
							item.playlistState.syncFromPlayer();
						}
					},
					onStateChange: function ( e ) {
						ctx.readyFired = true;
						var isPlaying = ( e.data === 1 || e.data === 3 );
						if ( item.playlistState ) {
							item.playlistState.setPlayingVisualState( isPlaying );
							item.playlistState.syncFromPlayer();
						}
						if ( e.data === 1 && CAPTIONS_ENABLED ) {
							if ( ! ctx.playing ) {
								ctx.playing = true;
								if ( ! ctx.done ) {
									ctx.tries = 0;
								}
							}
							if ( ctx.lang ) {
								applyCaptions( e.target, ctx );
							} else if ( ! ctx.forcedCaptions ) {
								suppressStickyCaptions( e.target, ctx, true );
							}
						}
					}
				}
			} );
			ctx.player = player;
			if ( item.playlistState && player ) {
				item.playlistState.player = player;
			}
			sendListeningHandshake( item.el, ctx.listenerId );
			window.setTimeout( function () {
				sendListeningHandshake( item.el, ctx.listenerId );
				if ( CAPTIONS_ENABLED ) {
					if ( ctx.lang && ! ctx.done ) {
						applyCaptions( ctx.player, ctx );
					} else if ( ! ctx.lang && ! ctx.forcedCaptions ) {
						suppressStickyCaptions( ctx.player, ctx, false );
					}
				}
			}, 350 );
		} catch ( e ) {
			log( 'impossibile collegare il player', e );
		}
	}

	function register( el, lang, forcedCaptions, isNocookie, playlistState, hl ) {
		var item = {
			el: el,
			lang: lang,
			forcedCaptions: forcedCaptions,
			hl: hl || '',
			isNocookie: isNocookie,
			playlistState: playlistState
		};
		if ( apiState === 2 ) {
			attach( item );
		} else {
			queue.push( item );
			loadApi();
		}
	}

	function scan() {
		var frames = document.getElementsByTagName( 'iframe' );
		Array.prototype.forEach.call( frames, function ( el ) {
			var realSrc = getFrameSrc( el );
			if ( ! isYoutubeEmbed( realSrc ) ) {
				return;
			}

			recordSourceCaptionPrefs( el, realSrc );

			var playlistInfo = getPlaylistInfo( realSrc );
			var consentBlocked = isConsentBlocked( el );
			var playlistState = null;

			if ( consentBlocked ) {
				hideExistingBadgeForIframe( el );
				return;
			}

			if ( playlistInfo ) {
				for ( var pi = playlistStates.length - 1; pi >= 0; pi-- ) {
					if ( playlistStates[ pi ].iframe === el ) {
						if ( playlistStates[ pi ].badge && document.body.contains( playlistStates[ pi ].badge ) ) {
							playlistState = playlistStates[ pi ];
							playlistState.badge.hidden = false;
							alignBadgeToIframe( playlistState.badge, el, playlistState.container );
						} else {
							playlistStates.splice( pi, 1 );
						}
						break;
					}
				}
				if ( ! playlistState ) {
					el.setAttribute( 'data-mce-yt-pl-init', '1' );
					playlistState = setupPlaylistController( el, playlistInfo );
				}
			}

			var activeSrc = el.getAttribute( 'src' ) || '';
			if ( ! isYoutubeEmbed( activeSrc ) ) {
				return;
			}

			if ( el.getAttribute( 'data-mce-yt-src' ) === activeSrc ) {
				return;
			}

			var lang = getLang( activeSrc );
			var forcedCaptions = hasForcedCaptions( activeSrc );
			var hl = extractParam( activeSrc, 'hl' );
			var isNocookie = isNocookieEmbed( activeSrc );
			var inherited = findInheritedCaptionPref( el, activeSrc );

			var paramsToAdd = [];
			var hasJsApi = /[?&;](?:amp;|#038;)?enablejsapi=1/.test( activeSrc );
			if ( ! hasJsApi ) {
				paramsToAdd.push( 'enablejsapi=1' );
			}

			if ( inherited ) {
				if ( inherited.lang && ! lang ) {
					lang = inherited.lang;
					paramsToAdd.push( 'cc_lang_pref=' + encodeURIComponent( inherited.lang ) );
				}
				if ( ( inherited.forcedCaptions || inherited.lang ) && ! forcedCaptions && ! hasDisabledCaptions( activeSrc ) ) {
					forcedCaptions = true;
					paramsToAdd.push( 'cc_load_policy=1' );
				}
				if ( inherited.hl && ! hl ) {
					hl = inherited.hl;
					paramsToAdd.push( 'hl=' + encodeURIComponent( inherited.hl ) );
				}
			}

			if ( ! hasJsApi && ! lang && ! forcedCaptions && ! /[?&;](?:amp;|#038;)?cc_load_policy=/i.test( activeSrc ) ) {
				paramsToAdd.push( 'cc_load_policy=0' );
			}

			var needsPlayer = !! playlistState || ( CAPTIONS_ENABLED && ( !! lang || ! forcedCaptions ) );

			if ( ! needsPlayer ) {
				return;
			}

			if ( ! paramsToAdd.length ) {
				el.setAttribute( 'data-mce-yt-src', activeSrc );
				register( el, lang, forcedCaptions, isNocookie, playlistState, hl );
				return;
			}

			el.addEventListener( 'load', function () {
				register( el, lang, forcedCaptions, isNocookie, playlistState, hl );
			}, { once: true } );

			var hashIdx = activeSrc.indexOf( '#' );
			var baseSrc = hashIdx === -1 ? activeSrc : activeSrc.slice( 0, hashIdx );
			var hashPart = hashIdx === -1 ? '' : activeSrc.slice( hashIdx );
			var updatedSrc = baseSrc + ( baseSrc.indexOf( '?' ) === -1 ? '?' : '&' ) + paramsToAdd.join( '&' ) + hashPart;
			var isPopupFrame = ( el.getAttribute( 'data-pivp-popup' ) === '1' );
			if ( isPopupFrame ) {
				el.__hvo_updating_src = true;
			}
			el.setAttribute( 'data-mce-yt-src', updatedSrc );
			el.setAttribute( 'src', updatedSrc );
			if ( isPopupFrame ) {
				window.setTimeout( function () {
					el.__hvo_updating_src = false;
				}, 0 );
			}
		} );
	}

	var timer = null;
	function scheduleScan() {
		if ( timer ) {
			return;
		}
		timer = window.setTimeout( function () {
			timer = null;
			scan();
		}, 150 );
	}

	function init() {
		window.addEventListener( 'message', handleYoutubePostMessage );
		scan();

		document.addEventListener( 'click', function ( ev ) {
			if ( ! playlistStates.length ) {
				return;
			}
			var target = ev.target;
			playlistStates.forEach( function ( st ) {
				if ( st.isOpen && st.badge && ! st.badge.contains( target ) ) {
					st.closeMenu();
				}
			} );
		} );

		document.addEventListener( 'keydown', function ( ev ) {
			if ( ev.key === 'Escape' && playlistStates.length ) {
				playlistStates.forEach( function ( st ) {
					if ( st.isOpen ) {
						st.closeMenu();
					}
				} );
			}
		} );

		if ( 'MutationObserver' in window ) {
			new MutationObserver( function ( mutations ) {
				var urgent = false;
				for ( var mi = 0; mi < mutations.length; mi++ ) {
					var m = mutations[ mi ];
					if ( m.type === 'childList' && m.addedNodes && m.addedNodes.length ) {
						for ( var ni = 0; ni < m.addedNodes.length; ni++ ) {
							var node = m.addedNodes[ ni ];
							if ( node && node.nodeType === 1 ) {
								if (
									( node.tagName === 'IFRAME' && node.getAttribute( 'data-pivp-popup' ) === '1' )
									|| ( node.querySelector && node.querySelector( 'iframe[data-pivp-popup="1"]' ) )
								) {
									urgent = true;
									break;
								}
							}
						}
					}
					if ( urgent ) {
						break;
					}
				}
				if ( urgent ) {
					window.setTimeout( scan, 0 );
				} else {
					scheduleScan();
				}
			} ).observe( document.documentElement, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: [ 'src', 'data-src-cmplz', 'data-src', 'data-lazy-src', 'data-litespeed-src' ]
			} );
		}
	}

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', init );
	} else {
		init();
	}
}() );
