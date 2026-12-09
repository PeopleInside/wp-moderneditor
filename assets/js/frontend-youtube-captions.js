/**
 * Modern Classic Editor - sottotitoli YouTube tradotti (frontend).
 *
 * Se un iframe YouTube ha cc_lang_pref=XX e il video non ha una traccia
 * sottotitoli in quella lingua, chiede al player di usare la traduzione
 * automatica di YouTube verso XX. Se la traccia esiste già, la seleziona.
 *
 * ATTENZIONE: usa opzioni non documentate del player (getOption/setOption
 * sul modulo "captions"): YouTube può modificarle senza preavviso.
 * Per il debug aggiungere ?mceytdebug=1 all'URL della pagina e aprire la console.
 */
( function () {
	'use strict';

	var DEBUG = /[?&]mceytdebug=1/.test( window.location.search );
	var MAX_TRIES = 25;
	var apiState = 0; // 0 = non richiesta, 1 = in caricamento, 2 = pronta
	var queue = [];

	function log() {
		if ( DEBUG && window.console ) {
			window.console.log.apply( window.console, [ '[MCE YT captions]' ].concat( [].slice.call( arguments ) ) );
		}
	}

	function isYoutubeEmbed( src ) {
		return /^(?:https?:)?\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\//i.test( src );
	}

	function getLang( src ) {
		var m = src.match( /[?&;](?:amp;|#038;)?cc_lang_pref=([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)?)/ );
		return m ? m[1] : '';
	}

	function baseLang( code ) {
		return String( code || '' ).toLowerCase().split( /[-_]/ )[0];
	}

	function loadApi() {
		if ( apiState !== 0 ) {
			return;
		}
		apiState = 1;
		var previous = window.onYouTubeIframeAPIReady;
		window.onYouTubeIframeAPIReady = function () {
			if ( typeof previous === 'function' ) {
				try { previous(); } catch ( e ) {}
			}
			apiState = 2;
			queue.splice( 0 ).forEach( attach );
		};
		if ( window.YT && window.YT.Player ) {
			window.onYouTubeIframeAPIReady();
			return;
		}
		var s = document.createElement( 'script' );
		s.src = 'https://www.youtube.com/iframe_api';
		s.async = true;
		document.head.appendChild( s );
	}

	// Esegue un comando del player: usa il metodo se YouTube lo espone,
	// altrimenti lo invia all'iframe con postMessage (stesso canale del player).
	function command( player, func, args ) {
		try {
			if ( typeof player[ func ] === 'function' ) {
				return player[ func ].apply( player, args );
			}
			var frame = typeof player.getIframe === 'function' ? player.getIframe() : null;
			if ( frame && frame.contentWindow ) {
				log( 'via postMessage:', func, args );
				frame.contentWindow.postMessage( JSON.stringify( { event: 'command', func: func, args: args } ), '*' );
			} else {
				log( 'comando non eseguibile:', func );
			}
		} catch ( e ) {
			log( 'errore comando', func, e );
		}
		return undefined;
	}

	function currentTranslation( player ) {
		try {
			var t = player.getOption( 'captions', 'track' );
			if ( t && t.translationLanguage ) {
				return t.translationLanguage.languageCode || t.translationLanguage;
			}
		} catch ( e ) {}
		return '';
	}

	function applyCaptions( player, ctx ) {
		if ( ctx.done || ctx.tries >= MAX_TRIES ) {
			return;
		}
		ctx.tries++;

		var list = null;

		if ( ! ctx.logged ) {
			ctx.logged = true;
			var methods = {};
			[ 'loadModule', 'getOption', 'setOption', 'getOptions', 'getIframe' ].forEach( function ( n ) {
				methods[ n ] = typeof player[ n ];
			} );
			log( 'metodi disponibili sul player:', methods );
			try {
				if ( typeof player.getOptions === 'function' ) {
					log( 'moduli esposti:', player.getOptions() );
				}
			} catch ( e ) {}
		}

		// loadModule e getOption vanno chiamati separatamente: se YouTube non
		// espone più loadModule, getOption deve comunque essere provato.
		try {
			if ( typeof player.loadModule === 'function' ) {
				player.loadModule( 'captions' );
			} else if ( typeof player.getIframe === 'function' ) {
				var frame = player.getIframe();
				if ( frame && frame.contentWindow ) {
					frame.contentWindow.postMessage(
						JSON.stringify( { event: 'command', func: 'loadModule', args: [ 'captions' ] } ),
						'*'
					);
				}
			}
		} catch ( e ) {
			log( 'errore loadModule', e );
		}
		try {
			if ( typeof player.getOption === 'function' ) {
				list = player.getOption( 'captions', 'tracklist' );
			} else {
				log( 'getOption non disponibile: YouTube non espone più il modulo captions in questo player' );
			}
		} catch ( e ) {
			log( 'errore getOption', e );
		}
		log( 'tentativo', ctx.tries, 'tracklist:', list );
		if ( ! list || ! list.length ) {
			return; // le tracce non sono ancora disponibili: si riprova al prossimo evento
		}

		var i, native = null;
		for ( i = 0; i < list.length; i++ ) {
			if ( baseLang( list[ i ].languageCode ) === baseLang( ctx.lang ) ) {
				native = list[ i ];
				break;
			}
		}
		if ( native ) {
			log( 'traccia nativa trovata', native.languageCode );
			command( player, 'setOption', [ 'captions', 'track', { languageCode: native.languageCode } ] );
			ctx.done = true;
			return;
		}

		// Nessuna traccia nella lingua richiesta: traduzione automatica dalla prima traccia.
		var target = { languageCode: ctx.lang, languageName: ctx.lang };
		try {
			var langs = player.getOption( 'captions', 'translationLanguages' ) || [];
			for ( i = 0; i < langs.length; i++ ) {
				if ( baseLang( langs[ i ].languageCode ) === baseLang( ctx.lang ) ) {
					target = langs[ i ];
					break;
				}
			}
		} catch ( e ) {}

		ctx.done = true;
		var base = list[ 0 ];
		log( 'traduzione automatica', base.languageCode, '->', target );
		command( player, 'setOption', [ 'captions', 'track', { languageCode: base.languageCode, translationLanguage: target } ] );

		// Verifica e, se serve, alternative (le forme accettate non sono documentate).
		window.setTimeout( function () {
			if ( baseLang( currentTranslation( player ) ) === baseLang( ctx.lang ) ) {
				log( 'traduzione attiva' );
				return;
			}
			log( 'tentativo alternativo' );
			command( player, 'setOption', [ 'captions', 'track', { translationLanguage: ctx.lang } ] );
			command( player, 'setOption', [ 'captions', 'translationLanguage', ctx.lang ] );
		}, 1500 );
	}

	function attach( item ) {
		var ctx = { lang: item.lang, tries: 0, done: false };
		try {
			new window.YT.Player( item.el, {
				events: {
					onReady: function ( e ) { applyCaptions( e.target, ctx ); },
					onApiChange: function ( e ) { applyCaptions( e.target, ctx ); },
					onStateChange: function ( e ) {
						if ( e.data === 1 ) { // in riproduzione
							applyCaptions( e.target, ctx );
						}
					}
				}
			} );
		} catch ( e ) {
			log( 'impossibile collegare il player', e );
		}
	}

	function register( el, lang ) {
		var item = { el: el, lang: lang };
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
			if ( el.getAttribute( 'data-mce-yt' ) ) {
				return;
			}
			var src = el.getAttribute( 'src' ) || '';
			var lang = isYoutubeEmbed( src ) ? getLang( src ) : '';
			if ( ! lang ) {
				return;
			}
			el.setAttribute( 'data-mce-yt', '1' );

			if ( /[?&;](?:amp;|#038;)?enablejsapi=1/.test( src ) ) {
				register( el, lang );
				return;
			}
			// Senza enablejsapi=1 il player non è controllabile: lo aggiungiamo e
			// colleghiamo il player a ricaricamento avvenuto.
			el.addEventListener( 'load', function () { register( el, lang ); }, { once: true } );
			el.setAttribute( 'src', src + ( src.indexOf( '?' ) === -1 ? '?' : '&' ) + 'enablejsapi=1' );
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
		scan();
		// Iframe aggiunti o attivati dopo (es. dopo il consenso cookie).
		if ( 'MutationObserver' in window ) {
			new MutationObserver( scheduleScan ).observe( document.documentElement, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: [ 'src' ]
			} );
		}
	}

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', init );
	} else {
		init();
	}
}() );
