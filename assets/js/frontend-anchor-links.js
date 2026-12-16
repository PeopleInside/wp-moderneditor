/**
 * Gestione fluida e affidabile dei link ad ancora (#) nelle anteprime WordPress
 * (?preview=true / ?preview_id=... / is_preview()) e sul front-end del sito.
 *
 * Funzionalità:
 *  - Corregge URL di anteprima malformati in cui ?preview_id=...&preview=true è finito DOPO l'#ancora
 *    (es. /pagina/#pt/?preview_id=17089&preview_nonce=...&preview=true -> /pagina/?preview_id=...&preview=true#pt).
 *  - In anteprima WordPress intercetta anche i link con URL/slug della stessa pagina + #ancora,
 *    evitando di uscire dalla modalità anteprima (verso pagina vecchia o 404).
 *  - Ignora eventuali ID duplicati ereditati su tag <a href="#id" id="id">, saltando al nodo target reale visibile.
 *  - Supporta sia [id] che i vecchi <a name="...">, gli ID URL-encoded, le ancore vuote <a> e contenitori scrollabili del tema.
 *  - Compensa l'altezza della barra admin di WordPress (#wpadminbar) visibile durante l'anteprima o da loggati.
 */
( function () {
	'use strict';

	// 0. Se i parametri di anteprima (?preview_id=... / ?preview=true) sono finiti DOPO #ancora
	//    (es. .../pagina/#pt/?preview_id=17089&preview_nonce=xxx&preview=true), il server non riceve
	//    i parametri di anteprima. Riordina subito l'URL così WordPress carica l'anteprima corretta con #pt.
	( function normalizeMalformedPreviewHashUrl() {
		var h = window.location && window.location.hash ? window.location.hash : '';
		if ( ! h || h.length < 2 ) {
			return;
		}
		var qIdx = h.indexOf( '?' );
		if ( qIdx === -1 ) {
			return;
		}
		var hashPart = h.slice( 1, qIdx ).replace( /\/+$/, '' );
		var queryPart = h.slice( qIdx + 1 );
		if ( ! /(?:^|&)(?:preview=true|preview_id=\d+|preview_nonce=[a-z0-9]+)/i.test( queryPart ) ) {
			return;
		}
		var mergedParams;
		if ( typeof URLSearchParams === 'function' ) {
			mergedParams = new URLSearchParams( window.location.search || '' );
			var hashParams = new URLSearchParams( queryPart );
			hashParams.forEach( function ( val, key ) {
				mergedParams.set( key, val );
			} );
			var finalQuery = mergedParams.toString();
			var fixedUrl = window.location.pathname + ( finalQuery ? '?' + finalQuery : '' ) + ( hashPart ? '#' + hashPart : '' );
			window.location.replace( fixedUrl );
		} else {
			var existingSearch = window.location.search ? window.location.search.replace( /^\?/, '' ) : '';
			var combinedQuery = existingSearch ? ( existingSearch + '&' + queryPart ) : queryPart;
			window.location.replace( window.location.pathname + '?' + combinedQuery + ( hashPart ? '#' + hashPart : '' ) );
		}
	} )();

	var cfg = window.mceFrontendAnchorsConfig || {};
	var initialHashTimer = null;
	var userInteractedScroll = false;

	function markUserScroll() {
		userInteractedScroll = true;
	}
	if ( typeof window.addEventListener === 'function' ) {
		window.addEventListener( 'wheel', markUserScroll, { passive: true, once: true } );
		window.addEventListener( 'touchstart', markUserScroll, { passive: true, once: true } );
	}

	function trimSlashes( path ) {
		return ( path || '' ).replace( /\/+$/, '' );
	}

	function stripWww( host ) {
		return ( host || '' ).toLowerCase().replace( /^www\./, '' );
	}

	function decodeSafe( value ) {
		if ( ! value ) {
			return '';
		}
		try {
			return decodeURIComponent( value );
		} catch ( e ) {
			return value;
		}
	}

	function cleanAnchorFragment( rawFragment ) {
		var clean = ( rawFragment || '' ).replace( /^#+/, '' ).trim();
		var qIdx = clean.indexOf( '?' );
		if ( qIdx !== -1 ) {
			clean = clean.slice( 0, qIdx );
		}
		return clean.replace( /\/+$/, '' );
	}

	function isSameLinkSelfAnchor( el, rawHash, decodedHash ) {
		if ( ! el || ! el.tagName || el.tagName.toLowerCase() !== 'a' ) {
			return false;
		}
		var href = ( el.getAttribute( 'href' ) || '' ).trim();
		if ( ! href ) {
			return false;
		}
		var hashIdx = href.indexOf( '#' );
		if ( hashIdx === -1 ) {
			return false;
		}
		var h = cleanAnchorFragment( href.slice( hashIdx + 1 ) );
		return h === rawHash || h === decodedHash || decodeSafe( h ) === decodedHash;
	}

	function isElementVisible( el ) {
		if ( ! el || el.nodeType !== 1 ) {
			return false;
		}
		var cur = el;
		while ( cur && cur.nodeType === 1 ) {
			if ( cur.hasAttribute && cur.hasAttribute( 'hidden' ) ) {
				return false;
			}
			if ( typeof window.getComputedStyle === 'function' ) {
				try {
					var cs = window.getComputedStyle( cur );
					if ( cs && ( cs.display === 'none' || cs.visibility === 'hidden' ) ) {
						return false;
					}
				} catch ( e ) {}
			}
			if ( cur === document.body || cur === document.documentElement ) {
				break;
			}
			cur = cur.parentElement;
		}
		return true;
	}

	function pickPreferredMatch( candidates, excludeSelfLink, raw, decoded ) {
		var visibleFallback = null;
		var hiddenMatch = null;
		for ( var i = 0; i < candidates.length; i++ ) {
			var el = candidates[ i ];
			if ( excludeSelfLink && isSameLinkSelfAnchor( el, raw, decoded ) ) {
				continue;
			}
			if ( isElementVisible( el ) ) {
				return el;
			}
			if ( ! hiddenMatch ) {
				hiddenMatch = el;
			}
		}
		return visibleFallback || hiddenMatch;
	}

	function findAnchorTarget( hash ) {
		var raw = cleanAnchorFragment( hash );
		if ( ! raw ) {
			return null;
		}
		var decoded = decodeSafe( raw );
		var rawLower = raw.toLowerCase();
		var decodedLower = decoded.toLowerCase();

		var allWithId = document.querySelectorAll( '[id]' );
		var exactIdMatches = [];
		var ciIdMatches = [];

		for ( var i = 0; i < allWithId.length; i++ ) {
			var el = allWithId[ i ];
			var eid = el.getAttribute( 'id' );
			if ( ! eid ) {
				continue;
			}
			if ( eid === raw || eid === decoded ) {
				exactIdMatches.push( el );
			} else if ( eid.toLowerCase() === rawLower || eid.toLowerCase() === decodedLower ) {
				ciIdMatches.push( el );
			}
		}

		// Priorità 1: elemento visibile esatto per ID che NON sia un <a href="#..."> duplicato su sé stesso.
		var match = pickPreferredMatch( exactIdMatches, true, raw, decoded );
		if ( match ) {
			return match;
		}

		// Priorità 2: ancore classiche con attributo [name].
		var allWithName = document.querySelectorAll( '[name]' );
		var exactNameMatches = [];
		var ciNameMatches = [];
		for ( var k = 0; k < allWithName.length; k++ ) {
			var nel = allWithName[ k ];
			var nm = nel.getAttribute( 'name' );
			if ( ! nm || isSameLinkSelfAnchor( nel, raw, decoded ) ) {
				continue;
			}
			if ( nm === raw || nm === decoded ) {
				exactNameMatches.push( nel );
			} else if ( nm.toLowerCase() === rawLower || nm.toLowerCase() === decodedLower ) {
				ciNameMatches.push( nel );
			}
		}

		match = pickPreferredMatch( exactNameMatches, false, raw, decoded );
		if ( match ) {
			return match;
		}

		// Priorità 3: match case-insensitive su ID o name.
		match = pickPreferredMatch( ciIdMatches, true, raw, decoded );
		if ( match ) {
			return match;
		}

		match = pickPreferredMatch( ciNameMatches, false, raw, decoded );
		if ( match ) {
			return match;
		}

		return exactIdMatches[ 0 ] || ciIdMatches[ 0 ] || null;
	}

	function getStickyOffset() {
		var offset = 16;
		var adminBar = document.getElementById( 'wpadminbar' );
		if ( adminBar ) {
			try {
				var style = window.getComputedStyle ? window.getComputedStyle( adminBar ) : null;
				var pos = style ? style.position : '';
				if ( pos === 'fixed' || pos === 'sticky' ) {
					var rect = adminBar.getBoundingClientRect();
					if ( rect && rect.height > 0 && rect.bottom > 0 ) {
						offset += rect.height;
					}
				}
			} catch ( err ) {}
		}
		return offset;
	}

	function getWindowScrollTop() {
		var se = document.scrollingElement;
		return Math.max(
			window.pageYOffset || 0,
			se ? se.scrollTop || 0 : 0,
			document.documentElement ? document.documentElement.scrollTop || 0 : 0,
			document.body ? document.body.scrollTop || 0 : 0
		);
	}

	function findScrollableContainer( el ) {
		var cur = el ? el.parentElement : null;
		while ( cur && cur !== document.documentElement ) {
			try {
				var cs = window.getComputedStyle ? window.getComputedStyle( cur ) : null;
				if ( cs ) {
					var oy = cs.overflowY;
					if ( ( oy === 'auto' || oy === 'scroll' || oy === 'overlay' ) && cur.scrollHeight > cur.clientHeight + 8 ) {
						// Se è document.body e la pagina usa comunque window come scroller principale, evita doppio scroll
						if ( cur === document.body && document.documentElement && document.documentElement.scrollHeight > window.innerHeight + 8 && ( window.pageYOffset > 0 || document.documentElement.scrollTop > 0 ) ) {
							return null;
						}
						return cur;
					}
				}
			} catch ( e ) {}
			cur = cur.parentElement;
		}
		return null;
	}

	function isBoxNonZero( rect ) {
		return !! ( rect && ( rect.height > 0 || rect.width > 0 || rect.top !== 0 || rect.bottom !== 0 || rect.left !== 0 || rect.right !== 0 ) );
	}

	function getTargetRect( target ) {
		if ( ! target || typeof target.getBoundingClientRect !== 'function' ) {
			return null;
		}
		var rect = target.getBoundingClientRect();
		var hasClientRects = typeof target.getClientRects === 'function' && target.getClientRects().length > 0;

		// Se ha rettangoli di layout reali (incluso un'ancora inline già allineata esattamente a top:0)
		if ( hasClientRects || isBoxNonZero( rect ) ) {
			return rect;
		}

		// Se un'ancora vuota collassata (<a id="pt"></a>) non ha client rects, usa Range o il nodo adiacente
		if ( typeof document.createRange === 'function' ) {
			try {
				var range = document.createRange();
				range.selectNode( target );
				var rRect = range.getBoundingClientRect();
				if ( isBoxNonZero( rRect ) ) {
					return rRect;
				}
			} catch ( errRange ) {}
		}

		var sibling = target.nextElementSibling;
		while ( sibling ) {
			if ( isElementVisible( sibling ) && typeof sibling.getBoundingClientRect === 'function' ) {
				var sRect = sibling.getBoundingClientRect();
				if ( isBoxNonZero( sRect ) ) {
					return sRect;
				}
			}
			sibling = sibling.nextElementSibling;
		}

		var parent = target.parentElement;
		if ( parent && parent !== document.body && parent !== document.documentElement ) {
			var parentTag = parent.tagName ? parent.tagName.toLowerCase() : '';
			// Solo su blocchi di testo compatti o se il blocco contenitore è piccolo
			if ( /^(p|h[1-6]|li|dt|dd|blockquote|figcaption|span|strong|em)$/.test( parentTag ) && typeof parent.getBoundingClientRect === 'function' ) {
				var pRect = parent.getBoundingClientRect();
				if ( isBoxNonZero( pRect ) ) {
					return pRect;
				}
				var pNext = parent.nextElementSibling;
				if ( pNext && isElementVisible( pNext ) && typeof pNext.getBoundingClientRect === 'function' ) {
					var pnRect = pNext.getBoundingClientRect();
					if ( isBoxNonZero( pnRect ) ) {
						return pnRect;
					}
				}
			}
		}

		return rect;
	}

	function scrollToAnchorTarget( target, rawHash, updateHistory, instant ) {
		if ( ! target ) {
			return false;
		}
		var cleanHash = cleanAnchorFragment( rawHash );
		var behavior = instant ? 'auto' : 'smooth';
		var stickyOffset = getStickyOffset();
		var rect = getTargetRect( target );

		var scrollContainer = findScrollableContainer( target );
		if ( scrollContainer && typeof scrollContainer.scrollTo === 'function' ) {
			try {
				var cRect = scrollContainer.getBoundingClientRect();
				var cTop = scrollContainer.scrollTop || 0;
				var relTop = rect ? ( rect.top - cRect.top ) : 0;
				var nextContainerY = Math.max( 0, cTop + relTop - 16 );
				scrollContainer.scrollTo( { top: nextContainerY, behavior: behavior } );
			} catch ( errCont ) {
				try {
					target.scrollIntoView( { behavior: behavior, block: 'start' } );
				} catch ( errCont2 ) {
					target.scrollIntoView( true );
				}
			}
		} else {
			try {
				var scrollTop = getWindowScrollTop();
				if ( rect && isBoxNonZero( rect ) ) {
					var targetY = Math.max( 0, scrollTop + rect.top - stickyOffset );
					window.scrollTo( { top: targetY, behavior: behavior } );
				} else if ( typeof target.scrollIntoView === 'function' ) {
					target.scrollIntoView( { behavior: behavior, block: 'start' } );
				}
			} catch ( err ) {
				try {
					target.scrollIntoView( { behavior: behavior, block: 'start' } );
				} catch ( err2 ) {
					target.scrollIntoView( true );
				}
			}
		}

		if ( updateHistory && cleanHash && window.history && typeof window.history.replaceState === 'function' ) {
			try {
				window.history.replaceState( null, '', window.location.pathname + window.location.search + '#' + cleanHash );
			} catch ( errHist ) {}
		}
		return true;
	}

	function isCurrentPreviewUrl() {
		if ( cfg.isPreview ) {
			return true;
		}
		var search = window.location && window.location.search ? window.location.search : '';
		return /(?:^\?|&)(?:preview=true|preview_id=\d+)/i.test( search );
	}

	function extractSamePageHash( anchorEl ) {
		if ( ! anchorEl ) {
			return null;
		}
		var rawHref = ( anchorEl.getAttribute( 'href' ) || '' ).trim();
		if ( ! rawHref || rawHref === '#' || rawHref === '#!' ) {
			return null;
		}

		// Ignora trigger UI di tab/accordion/bootstrap o barra admin WordPress
		if (
			( typeof anchorEl.closest === 'function' && anchorEl.closest( '#wpadminbar' ) ) ||
			anchorEl.getAttribute( 'role' ) === 'tab' ||
			anchorEl.hasAttribute( 'data-toggle' ) ||
			anchorEl.hasAttribute( 'data-bs-toggle' )
		) {
			return null;
		}

		var hashIdx = rawHref.indexOf( '#' );
		if ( hashIdx === -1 ) {
			return null;
		}

		var hash = cleanAnchorFragment( rawHref.slice( hashIdx + 1 ) );
		if ( ! hash ) {
			return null;
		}

		// Caso 1: collegamento locale puro "#sezione"
		if ( hashIdx === 0 ) {
			return hash;
		}

		// Caso 2: URL completo o path relativo con #sezione
		try {
			var parsed = new URL( rawHref, window.location.href );
			var cur = new URL( window.location.href );
			var sameHost = stripWww( parsed.hostname ) === stripWww( cur.hostname );
			if ( ! sameHost ) {
				return null;
			}

			var parsedPath = trimSlashes( parsed.pathname );
			var curPath = trimSlashes( cur.pathname );

			if ( parsedPath === curPath && parsed.search === cur.search ) {
				return hash;
			}

			// In anteprima WordPress (?p=123&preview=true o ?preview_id=123) cattura anche link che puntano al permalink/slug della pagina stessa
			if ( isCurrentPreviewUrl() ) {
				if ( parsedPath && curPath && parsedPath === curPath ) {
					return hash;
				}
				if ( cfg.permalinkPath && parsedPath === trimSlashes( cfg.permalinkPath ) ) {
					return hash;
				}
				if ( cfg.postSlug ) {
					var slugSuffix = '/' + String( cfg.postSlug ).toLowerCase();
					if ( parsedPath.toLowerCase().slice( -slugSuffix.length ) === slugSuffix ) {
						return hash;
					}
				}
				if ( cfg.postId && parsed.search ) {
					var qId = parsed.searchParams.get( 'p' ) || parsed.searchParams.get( 'page_id' ) || parsed.searchParams.get( 'preview_id' );
					if ( qId && parseInt( qId, 10 ) === parseInt( cfg.postId, 10 ) ) {
						return hash;
					}
				}
			}
		} catch ( errUrl ) {}

		return null;
	}

	document.addEventListener( 'click', function ( ev ) {
		if ( ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey ) {
			return;
		}
		var targetEl = ev.target;
		if ( ! targetEl || typeof targetEl.closest !== 'function' ) {
			return;
		}
		var anchorEl = targetEl.closest( 'a[href*="#"]' );
		if ( ! anchorEl ) {
			return;
		}

		var hash = extractSamePageHash( anchorEl );
		if ( ! hash ) {
			return;
		}

		var dest = findAnchorTarget( hash );
		if ( dest ) {
			ev.preventDefault();
			if ( typeof ev.stopPropagation === 'function' ) {
				ev.stopPropagation();
			}
			scrollToAnchorTarget( dest, hash, true, false );
		} else if ( isCurrentPreviewUrl() && anchorEl.getAttribute( 'href' ).trim().charAt( 0 ) !== '#' ) {
			// Anche se l'ancora non esiste ancora, evita di abbandonare l'anteprima verso un 404 o una pagina non aggiornata
			ev.preventDefault();
		}
	}, true );

	function handleInitialHash( delayMs, forceCheck ) {
		if ( userInteractedScroll && ! forceCheck ) {
			return;
		}
		if ( ! window.location.hash || window.location.hash.length <= 1 ) {
			return;
		}
		var rawHash = cleanAnchorFragment( window.location.hash );
		if ( ! rawHash ) {
			return;
		}
		window.clearTimeout( initialHashTimer );
		initialHashTimer = window.setTimeout( function () {
			if ( userInteractedScroll && ! forceCheck ) {
				return;
			}
			var dest = findAnchorTarget( rawHash );
			if ( dest ) {
				scrollToAnchorTarget( dest, rawHash, false, true );
			}
		}, delayMs || 60 );
	}

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', function () {
			handleInitialHash( 40, false );
		} );
	} else {
		handleInitialHash( 40, false );
	}

	window.addEventListener( 'load', function () {
		handleInitialHash( 60, false );
	} );

	window.addEventListener( 'hashchange', function () {
		handleInitialHash( 20, true );
	} );
} )();
