/**
 * Plugin TinyMCE custom: anteprima live degli embed (YouTube, Vimeo, ecc.)
 * quando l'utente incolla un URL su una riga propria.
 *
 * Sostituisce la funzionalità che in WordPress con TinyMCE 4 era fornita
 * dal plugin nativo "wpview", non disponibile per TinyMCE 7. Il contenuto
 * salvato nel post resta l'URL puro (dentro un blocco riconoscibile),
 * così il rendering finale sul frontend continua a passare da WP_Embed
 * in PHP, esattamente come l'editor classico nativo.
 */
( function () {
	'use strict';

	if ( typeof window.tinymce === 'undefined' ) {
		return;
	}

	var settings = window.mceModernSettings || {};

	// Riconosce URL "nudi" su una riga propria, dentro o fuori da un paragrafo.
	var URL_LINE_REGEX = /^https?:\/\/[^\s<]+$/i;

	// Tag che non devono mai comparire in un embed oEmbed legittimo
	// (player video/social restituiscono al massimo iframe/blockquote/script
	// di supporto): li rimuoviamo per intero, contenuto incluso.
	var DISALLOWED_TAGS = [ 'script', 'style', 'link', 'object', 'embed', 'meta', 'base', 'form' ];

	// Protocolli ammessi per attributi URL-like (href, src, ecc.):
	// blocca javascript:, data:text/html, vbscript: e simili.
	var SAFE_URL_PATTERN = /^(https?:|\/\/|\/|#)/i;
	var URL_LIKE_ATTRS = [ 'href', 'src', 'xlink:href', 'action', 'formaction' ];

	/**
	 * Sanifica un blocco HTML di anteprima oEmbed prima di inserirlo nel DOM
	 * dell'editor: l'HTML arriva da un servizio terzo (tramite il proxy
	 * oEmbed di WordPress) e non può essere considerato attendibile al 100%
	 * (provider oEmbed di terze parti, redirect, risposte malformate).
	 * Costruisce il markup in un documento inerte (non eseguibile, non
	 * agganciato al DOM visibile) tramite DOMParser, poi rimuove script/tag
	 * pericolosi, attributi "on*" e URL con protocollo non sicuro, e infine
	 * mette in sandbox eventuali iframe.
	 */
	function parseTimeParam( val ) {
		if ( ! val ) return 0;
		val = String( val ).trim().toLowerCase();
		if ( /^\d+s?$/i.test( val ) ) {
			return parseInt( val, 10 );
		}
		var seconds = 0;
		var h = val.match( /(\d+)h/i );
		var m = val.match( /(\d+)m/i );
		var s = val.match( /(\d+)s/i );
		if ( h ) seconds += parseInt( h[1], 10 ) * 3600;
		if ( m ) seconds += parseInt( m[1], 10 ) * 60;
		if ( s ) seconds += parseInt( s[1], 10 );
		return seconds;
	}

	/**
	 * Parametri del player YouTube da conservare quando un URL (watch/embed/youtu.be)
	 * viene convertito in iframe: sottotitoli, lingua, controlli, ecc.
	 */
	var YT_PRESERVED_PARAMS = [
		'cc_load_policy', 'cc_lang_pref', 'hl', 'rel', 'controls', 'modestbranding',
		'iv_load_policy', 'autoplay', 'mute', 'loop', 'playlist', 'end', 'fs',
		'disablekb', 'playsinline', 'color'
	];

	function collectYoutubePlayerParams( u ) {
		var out = [];
		var qIndex = u.indexOf( '?' );
		if ( qIndex === -1 ) return out;
		var query = u.slice( qIndex + 1 ).split( '#' )[0];
		query.split( '&' ).forEach( function ( pair ) {
			var eq = pair.indexOf( '=' );
			var key = ( eq === -1 ? pair : pair.slice( 0, eq ) ).toLowerCase();
			var val = eq === -1 ? '' : pair.slice( eq + 1 );
			if ( YT_PRESERVED_PARAMS.indexOf( key ) !== -1 && /^[a-zA-Z0-9_,.\-]*$/.test( val ) ) {
				out.push( key + '=' + val );
			}
		} );
		return out;
	}

	function getYoutubeInfo( url ) {
		if ( ! url || typeof url !== 'string' ) return null;
		var u = url.trim();
		var isYtHost = /(?:https?:)?\/\/(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)\//i.test( u );
		if ( ! isYtHost ) return null;

		var videoId = '';
		var shortMatch = u.match( /(?:https?:)?\/\/(?:www\.)?youtu\.be\/([a-zA-Z0-9_-]{11})/i );
		if ( shortMatch ) {
			videoId = shortMatch[1];
		} else {
			var vMatch = u.match( /(?:https?:)?\/\/(?:www\.|m\.)?youtube(?:-nocookie)?\.com\/.*[?&]v=([a-zA-Z0-9_-]{11})/i );
			if ( vMatch ) {
				videoId = vMatch[1];
			} else {
				var embedMatch = u.match( /(?:https?:)?\/\/(?:www\.|m\.)?youtube(?:-nocookie)?\.com\/(?:embed|v|shorts|live)\/([a-zA-Z0-9_-]{11})/i );
				if ( embedMatch && embedMatch[1] !== 'videoseries' ) {
					videoId = embedMatch[1];
				}
			}
		}

		var listMatch = u.match( /[?&#]list=([a-zA-Z0-9_-]+)/i );
		var listId = listMatch ? listMatch[1] : '';

		if ( ! videoId && ! listId ) return null;

		var timeSeconds = 0;
		var tMatch = u.match( /[?&#](?:t|start)=([a-zA-Z0-9]+)/i );
		if ( tMatch ) {
			timeSeconds = parseTimeParam( tMatch[1] );
		}

		var embedUrl = videoId
			? 'https://www.youtube.com/embed/' + videoId
			: 'https://www.youtube.com/embed/videoseries';
		var params = [];
		if ( listId ) {
			params.push( 'list=' + listId );
		}
		if ( timeSeconds > 0 ) {
			params.push( 'start=' + timeSeconds );
		}
		params = params.concat( collectYoutubePlayerParams( u ) );
		if ( params.length > 0 ) {
			embedUrl += '?' + params.join( '&' );
		}

		return {
			videoId: videoId,
			listId: listId,
			isPlaylist: !! listId,
			startSeconds: timeSeconds,
			embedUrl: embedUrl
		};
	}

	function extractUrlQueryParam( url, paramName ) {
		var re = new RegExp( '[?&#](?:amp;)?' + paramName + '=([a-zA-Z0-9_,.-]+)', 'i' );
		var m = String( url || '' ).match( re );
		return m ? m[1] : '';
	}

	function appendQueryParamBeforeHash( url, key, val ) {
		var hashIdx = url.indexOf( '#' );
		var base = hashIdx === -1 ? url : url.slice( 0, hashIdx );
		var hash = hashIdx === -1 ? '' : url.slice( hashIdx );
		return base + ( base.indexOf( '?' ) === -1 ? '?' : '&' ) + key + '=' + val + hash;
	}

	/**
	 * Sanifica un blocco HTML di anteprima oEmbed prima di inserirlo nel DOM
	 * dell'editor: l'HTML arriva da un servizio terzo (tramite il proxy
	 * oEmbed di WordPress) e non può essere considerato attendibile al 100%
	 * (provider oEmbed di terze parti, redirect, risposte malformate).
	 * Costruisce il markup in un documento inerte (non eseguibile, non
	 * agganciato al DOM visibile) tramite DOMParser, poi rimuove script/tag
	 * pericolosi, attributi "on*" e URL con protocollo non sicuro, e infine
	 * mette in sandbox eventuali iframe.
	 */
	function sanitizeEmbedHtml( html, originalUrl ) {
		if ( ! html || typeof DOMParser === 'undefined' ) {
			return '';
		}

		var doc;
		try {
			doc = new DOMParser().parseFromString( html, 'text/html' );
		} catch ( e ) {
			return '';
		}

		DISALLOWED_TAGS.forEach( function ( tagName ) {
			var nodes = doc.querySelectorAll( tagName );
			nodes.forEach( function ( node ) {
				node.parentNode && node.parentNode.removeChild( node );
			} );
		} );

		var ytInfo = originalUrl ? getYoutubeInfo( originalUrl ) : null;

		var allNodes = doc.body ? doc.body.querySelectorAll( '*' ) : [];
		allNodes.forEach( function ( el ) {
			// Rimuove tutti gli attributi "on*" (onload, onerror, onclick, ...).
			Array.prototype.slice.call( el.attributes ).forEach( function ( attr ) {
				var name = attr.name.toLowerCase();

				if ( name.indexOf( 'on' ) === 0 ) {
					el.removeAttribute( attr.name );
					return;
				}

				if ( URL_LIKE_ATTRS.indexOf( name ) !== -1 && attr.value && ! SAFE_URL_PATTERN.test( attr.value.trim() ) ) {
					el.removeAttribute( attr.name );
				}
			} );

			if ( 'iframe' === el.tagName.toLowerCase() ) {
				if ( ! el.hasAttribute( 'sandbox' ) ) {
					el.setAttribute( 'sandbox', 'allow-scripts allow-same-origin allow-popups allow-presentation' );
				}

				if ( ytInfo ) {
					var currentSrc = el.getAttribute( 'src' ) || '';
					if ( currentSrc.indexOf( 'youtube' ) !== -1 || currentSrc.indexOf( 'youtu.be' ) !== -1 ) {
						var updatedSrc = currentSrc;
						if ( ytInfo.startSeconds > 0 && ! /[?&]start=/i.test( updatedSrc ) ) {
							updatedSrc = updatedSrc.replace( /([?&])t=[a-zA-Z0-9]+(&?)/i, '$1' ).replace( /[?&]$/, '' );
							updatedSrc = appendQueryParamBeforeHash( updatedSrc, 'start', String( ytInfo.startSeconds ) );
						}
						[ 'list', 'cc_lang_pref', 'cc_load_policy', 'hl' ].forEach( function ( paramKey ) {
							var origVal = extractUrlQueryParam( originalUrl, paramKey );
							if ( origVal && ! new RegExp( '[?&]' + paramKey + '=', 'i' ).test( updatedSrc ) ) {
								updatedSrc = appendQueryParamBeforeHash( updatedSrc, paramKey, origVal );
							}
						} );
						if ( updatedSrc !== currentSrc ) {
							el.setAttribute( 'src', updatedSrc );
						}
					}
				}
			}
		} );

		return doc.body ? doc.body.innerHTML : '';
	}

	function parseVimeoUrl( url ) {
		if ( ! url || typeof url !== 'string' ) return null;
		var u = url.trim();
		var m = u.match( /(?:https?:)?\/\/(?:www\.)?vimeo\.com\/(?:video\/)?([0-9]+)/i );
		if ( ! m ) return null;
		var videoId = m[1];
		var embedUrl = 'https://player.vimeo.com/video/' + videoId;
		var tMatch = u.match( /[?&#]t=([a-zA-Z0-9]+)/i );
		if ( tMatch ) {
			embedUrl += '#t=' + tMatch[1];
		}
		return {
			videoId: videoId,
			embedUrl: embedUrl
		};
	}

	/**
	 * Richiede l'anteprima HTML al proxy oEmbed di WordPress con fallback locale.
	 * Ritorna una Promise che risolve con l'HTML, o null se non embeddable.
	 */
	function fetchEmbedHtml( url ) {
		var localFallback = function () {
			var ytInfo = getYoutubeInfo( url );
			if ( ytInfo ) {
				return '<iframe src="' + ytInfo.embedUrl + '" width="560" height="314" allowfullscreen="allowfullscreen"></iframe>';
			}
			var vimeoInfo = parseVimeoUrl( url );
			if ( vimeoInfo ) {
				return '<iframe src="' + vimeoInfo.embedUrl + '" width="560" height="314" allowfullscreen="allowfullscreen"></iframe>';
			}
			return null;
		};

		if ( ! settings.oembedProxyUrl ) {
			return Promise.resolve( localFallback() );
		}

		var endpoint = settings.oembedProxyUrl +
			'?url=' + encodeURIComponent( url ) +
			( settings.postId ? '&post_id=' + encodeURIComponent( settings.postId ) : '' );

		return fetch( endpoint, {
			headers: { 'X-WP-Nonce': settings.restNonce || '' },
			credentials: 'same-origin',
		} )
			.then( function ( response ) {
				if ( ! response.ok ) {
					return localFallback();
				}
				return response.json();
			} )
			.then( function ( data ) {
				return ( data && data.html ) ? data.html : localFallback();
			} )
			.catch( function () {
				return localFallback();
			} );
	}

	tinymce.PluginManager.add( 'wpembedpreview', function ( editor ) {
		// Evita di richiedere più volte la stessa URL nella stessa sessione di editing.
		var cache = {};

		/**
		 * Cerca, dentro il nodo dato, paragrafi/testi che contengono
		 * solo un URL e li sostituisce con un blocco di anteprima.
		 */
		function scanAndPreview( node ) {
			var walker = document.createTreeWalker( node, NodeFilter.SHOW_TEXT );
			var textNode;
			var matches = [];

			while ( ( textNode = walker.nextNode() ) ) {
				var text = textNode.nodeValue.trim();
				if ( URL_LINE_REGEX.test( text ) ) {
					matches.push( { node: textNode, url: text } );
				}
			}

			matches.forEach( function ( match ) {
				var targetBlock = match.node.parentElement;
				if ( ! targetBlock ) {
					return;
				}
				// Se TinyMCE autolink ha avvolto l'URL in <p><a href="...">url</a></p>, sostituisci l'intero <p>.
				if (
					targetBlock.tagName === 'A' &&
					targetBlock.parentElement &&
					targetBlock.parentElement.tagName === 'P' &&
					targetBlock.parentElement.textContent.trim() === match.url
				) {
					targetBlock = targetBlock.parentElement;
				}
				if ( targetBlock.dataset.wpEmbedPreview === '1' ) {
					return;
				}
				if ( editor.dom && editor.dom.getParent( match.node, '.wp-embed-preview-block' ) ) {
					return;
				}
				// Solo se il paragrafo contiene ESCLUSIVAMENTE l'URL (niente altro testo).
				if ( targetBlock.textContent.trim() !== match.url ) {
					return;
				}

				var url = match.url;

				if ( cache[ url ] === false ) {
					return; // Già verificato come non-embeddable.
				}

				if ( cache[ url ] ) {
					renderPreview( targetBlock, url, cache[ url ] );
					return;
				}

				fetchEmbedHtml( url ).then( function ( html ) {
					var safeHtml = html ? sanitizeEmbedHtml( html, url ) : '';
					cache[ url ] = safeHtml || false;
					if ( safeHtml ) {
						renderPreview( targetBlock, url, safeHtml );
					}
				} );
			} );
		}

		function isYoutubePlaylistPreview( url, html ) {
			var ytInfo = getYoutubeInfo( url );
			if ( ytInfo && ytInfo.isPlaylist ) {
				return true;
			}
			return /youtube(?:-nocookie)?\.com\/embed(?:\/videoseries\b|[\/?][^"'\s]*(?:[?&](?:amp;|#038;)?(?:list=[a-zA-Z0-9_-]+|listType=playlist|playlist=[a-zA-Z0-9_-]+)))/i.test( String( html || '' ) );
		}

		function buildPlaylistBadgeHtml() {
			var isIt = settings.isItalian !== undefined
				? !! settings.isItalian
				: ( ( document.documentElement.lang || navigator.language || '' ).toLowerCase().indexOf( 'it' ) === 0 );
			var title = isIt ? 'Playlist YouTube' : 'YouTube Playlist';
			var sub = isIt ? 'Contiene più video' : 'Multiple videos';
			return '<div class="wp-embed-playlist-badge" contenteditable="false" style="display:inline-flex;align-items:center;gap:6px;margin:0 0 8px 0;padding:4px 10px;border-radius:6px;border:1px solid rgba(30,64,175,0.45);border-left:3px solid #1d4ed8;background:#0f172a;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:12px;line-height:1.35;font-weight:600;user-select:none;">' +
				'<span class="wp-embed-playlist-badge__icon" aria-hidden="true" style="color:#60a5fa;font-size:13px;">☰</span>' +
				'<span class="wp-embed-playlist-badge__title">' + title + '</span>' +
				'<span class="wp-embed-playlist-badge__sep" aria-hidden="true" style="opacity:0.5;">·</span>' +
				'<span class="wp-embed-playlist-badge__sub" style="font-weight:400;color:#93c5fd;">' + sub + '</span>' +
				'</div>';
		}

		/**
		 * Sostituisce il paragrafo contenente l'URL con un blocco di anteprima
		 * non editabile, mantenendo l'URL originale in un attributo dati:
		 * editor.save() (in editor-init.js) ripristina l'URL puro nella
		 * textarea, così il contenuto salvato resta lo stesso che produrrebbe
		 * l'editor classico nativo.
		 */
		function renderPreview( paragraph, url, html ) {
			if ( ! paragraph || paragraph.dataset.wpEmbedPreview === '1' ) {
				return;
			}

			var isPlaylist = isYoutubePlaylistPreview( url, html );
			var attrs = {
				class: 'wp-embed-preview-block',
				'data-wp-embed-preview': '1',
				'data-wp-embed-url': url,
				contenteditable: 'false',
			};
			if ( isPlaylist ) {
				attrs['data-wp-embed-playlist'] = '1';
			}

			var innerHtml = isPlaylist ? ( buildPlaylistBadgeHtml() + html ) : html;
			var wrapper = editor.dom.create( 'div', attrs, innerHtml );

			paragraph.dataset.wpEmbedPreview = '1';
			paragraph.replaceWith( wrapper );
		}

		// Esegue la scansione dopo modifiche al contenuto (paste, typing con pausa, undo/redo).
		editor.on( 'Change SetContent paste', function () {
			window.clearTimeout( editor._wpEmbedPreviewTimer );
			editor._wpEmbedPreviewTimer = window.setTimeout( function () {
				scanAndPreview( editor.getBody() );
			}, 400 );
		} );

		// Prima del salvataggio (editor.save / getContent), riconverte ogni
		// blocco di anteprima nel semplice URL testuale, per non salvare
		// l'HTML dell'embed (che verrebbe rigenerato da WP_Embed lato PHP).
		editor.on( 'GetContent', function ( e ) {
			var temp = document.createElement( 'div' );
			temp.innerHTML = e.content;

			temp.querySelectorAll( '[data-wp-embed-preview="1"]' ).forEach( function ( block ) {
				var url = block.getAttribute( 'data-wp-embed-url' ) || '';
				var p = document.createElement( 'p' );
				p.textContent = url;
				block.replaceWith( p );
			} );

			e.content = temp.innerHTML;
		} );
	} );
} )();
