/**
 * Reads text from the clipboard, optionally preferring Markdown for a Markdown tag.
 *
 * @param {function(string): void} onText
 * Receives the clipboard text, including an empty string for an empty result.
 *
 * @param {function(): void} onFailure
 * Runs when an available clipboard API fails to provide a result.
 *
 * @param {boolean} [preferMarkdown]
 * Whether to consider explicit Markdown and HTML before plain text.
 *
 * @returns {boolean}
 * Returns true when an API was used or failed, or false when no text-reading API is available.
 */
function read_clipboard_text(onText, onFailure, preferMarkdown)
{
    var clipText;

    try {
        if (window.clipboardData) {
            clipText = window.clipboardData.getData('Text');
        } else if (navigator.clipboard) {
            var clipboard = navigator.clipboard;

            if (preferMarkdown && typeof clipboard.read === 'function') {
                read_clipboard_formats(clipboard).then(function (formats) {
                    return formats.markdown || clipboard_html_to_markdown(formats.html) || formats.plain || '';
                }).then(onText, function () {
                    if (!read_clipboard_text(onText, onFailure)) {
                        onFailure();
                    }
                });

                return true;
            }

            if (typeof clipboard.readText !== 'function') {
                return false;
            }

            clipboard.readText().then(onText, onFailure);

            return true;
        } else {
            return false;
        }
    } catch (error) {
        clipText = null;
    }

    if (typeof clipText === 'string') {
        onText(clipText);
    } else {
        onFailure();
    }

    return true;
} // read_clipboard_text

/**
 * Maps an exposed clipboard media type to the representation used by the editor.
 *
 * @param {string} type
 * The media type reported by the clipboard, including any custom-format prefix.
 *
 * @returns {string}
 * Returns "plain", "markdown", "html", or an empty string for an unsupported type.
 */
function clipboard_text_format(type)
{
    var mediaType = type.replace(/^web /i, '').split(';')[0].trim().toLowerCase();

    switch (mediaType) {
        case 'text/plain':
            return 'plain';
        case 'text/markdown':
        case 'text/x-markdown':
            return 'markdown';
        case 'text/html':
            return 'html';
        default:
            return '';
    }
} // clipboard_text_format

/**
 * Reads the available text representations of one clipboard snapshot.
 *
 * @param {Clipboard} clipboard
 * The clipboard API that exposes the available media types.
 *
 * @returns {Promise<{plain?: string, markdown?: string, html?: string}>}
 * Resolves to the available representations. Rejects if none can be read and a read fails.
 */
async function read_clipboard_formats(clipboard)
{
    var items = await clipboard.read();
    var formats = {};
    var readError;

    for (var item of items) {
        for (var type of item.types) {
            var format = clipboard_text_format(type);

            if (!format || formats[format]) {
                continue;
            }

            try {
                var blob = await item.getType(type);
                formats[format] = await blob.text();
            } catch (error) {
                readError = error;
            }
        }
    }

    if (readError && Object.keys(formats).length === 0) {
        throw readError;
    }

    return formats;
} // read_clipboard_formats

/**
 * Converts a clipboard HTML fragment using the forum's Markdown converter.
 *
 * @param {string} [html]
 * The HTML representation of the copied content.
 *
 * @returns {string}
 * Returns Markdown or an empty string when no HTML content can be converted.
 */
function clipboard_html_to_markdown(html)
{
    if (!html || typeof convert_markdown_html_to_bbcode !== 'function') {
        return '';
    }

    // Keep pasted HTML out of the live document while converting it to text.
    var template = document.createElement('template');
    template.innerHTML = html;

    for (var node of template.content.querySelectorAll('script, style, title, noscript')) {
        node.remove();
    }

    return convert_markdown_html_to_bbcode(template.content);
} // clipboard_html_to_markdown

/**
 * Shows the forum warning for unavailable clipboard text.
 *
 * @param {function(): void} [onClose]
 * Runs after the warning is closed when supplied.
 */
function show_clipboard_warning(onClose)
{
    Forum.show_user_msgbox(msg_Warning, msg_TakeFromClipboardWarning, 'icon-warning.gif', [
        {
            caption: msg_OK,
            handler: function () {
                Forum.hide_user_msgbox();
            }
        }
    ], false, onClose);
} // show_clipboard_warning

var clipboard_paste_request = null;

/**
 * Dismisses the format choices and discards the pending clipboard paste.
 */
function close_clipboard_paste()
{
    clipboard_paste_request = null;

    var dialog = document.getElementById('clipboard_paste_dialog');

    if (dialog) {
        dialog.hidden = true;
        dialog.onclick = null;
    }
} // close_clipboard_paste

/**
 * Captures the editor selection before reading the clipboard or showing the format choices.
 *
 * @param {HTMLTextAreaElement} message
 * The message field receiving the paste.
 *
 * @param {HTMLButtonElement|null} [button]
 * The toolbar button, null for a toolbar paste without an anchor, or omitted for native paste.
 *
 * @returns {object}
 * Returns the pending request with the original editor contents and selection.
 */
function begin_clipboard_paste(message, button)
{
    close_clipboard_paste();

    clipboard_paste_request = {
        message: message,
        value: message.value,
        start: message.selectionStart,
        end: message.selectionEnd,
        fromToolbar: button !== undefined,
        button: button
    };

    return clipboard_paste_request;
} // begin_clipboard_paste

/**
 * Inserts the selected clipboard representation at the captured editor selection.
 *
 * @param {object} request
 * The pending request created by begin_clipboard_paste.
 *
 * @param {{plain?: string, markdown?: string, html?: string}} formats
 * The representations available at the start of the paste.
 *
 * @param {boolean} useMarkdown
 * Whether to use explicit Markdown or convert the HTML representation.
 */
function insert_clipboard_paste(request, formats, useMarkdown)
{
    if (clipboard_paste_request !== request) {
        return;
    }

    close_clipboard_paste();

    var message = request.message;

    if (document.getElementById('message') !== message || message.value !== request.value || message.readOnly) {
        return;
    }

    var markdown = useMarkdown ? formats.markdown || clipboard_html_to_markdown(formats.html) : '';
    var text = markdown || formats.plain;

    if (!text) {
        return;
    }

    text = text.replace(/\r\n?/g, '\n');

    message.focus();

    message.setSelectionRange(request.start, request.end);

    if (request.fromToolbar) {
        insert_tag('', text, text.length);

        return;
    }

    // Preserve the native undo history when the browser supports text insertion.
    try {
        if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) {
            return;
        }
    } catch (error) {
        // Continue with the textarea's range API if the command is blocked.
    }

    message.setRangeText(text, request.start, request.end, 'end');

    message.dispatchEvent(new Event('input', { bubbles: true }));
} // insert_clipboard_paste

/**
 * Places the format choices beside the toolbar button or the editor caret.
 *
 * @param {object} request
 * The pending request created by begin_clipboard_paste.
 *
 * @param {{plain?: string, markdown?: string, html?: string}} formats
 * The representations available at the start of the paste.
 */
function offer_clipboard_paste(request, formats)
{
    if (clipboard_paste_request !== request) {
        return;
    }

    var message = request.message;
    var dialog = document.getElementById('clipboard_paste_dialog');
    var hasMarkdown = Boolean(formats.markdown || formats.html);

    if (document.getElementById('message') !== message || message.value !== request.value) {
        close_clipboard_paste();

        return;
    }

    if (!dialog || !formats.plain || !hasMarkdown) {
        insert_clipboard_paste(request, formats, hasMarkdown && !formats.plain);

        return;
    }

    var anchor = (request.button || message).getBoundingClientRect();
    var left = anchor.left;
    var top = anchor.bottom;

    if (!request.button && typeof getCaretCoordinates === 'function') {
        var caret = getCaretCoordinates(message, request.end);
        left += Math.max(0, Math.min(anchor.width, caret.left - message.scrollLeft));
        top = Math.max(anchor.top, Math.min(anchor.bottom, anchor.top + caret.top + caret.height - message.scrollTop));
    }

    dialog.style.left = '0px';
    dialog.style.top = '0px';
    dialog.hidden = false;

    var gap = 6;
    var lastLeft = document.documentElement.clientWidth - dialog.offsetWidth - gap;
    var lastTop = window.innerHeight - dialog.offsetHeight - gap;
    dialog.style.left = (window.scrollX + Math.max(gap, Math.min(left, lastLeft))) + 'px';
    dialog.style.top = (window.scrollY + Math.max(gap, Math.min(top + gap, lastTop))) + 'px';
    dialog.onclick = function (event) {
        var option = event.target.closest('[data-paste-format]');

        if (!option) {
            return;
        }

        event.preventDefault();

        if (option.dataset.pasteFormat === 'close') {
            close_clipboard_paste();

            message.focus();
        } else {
            insert_clipboard_paste(request, formats, option.dataset.pasteFormat === 'markdown');
        }
    };

    dialog.focus({ preventScroll: true });
} // offer_clipboard_paste

/**
 * Reads text formats for the toolbar paste button and starts the paste.
 *
 * @param {HTMLButtonElement} [button]
 * The toolbar button used to anchor the format choices.
 *
 * @returns {boolean}
 * Returns false to suppress the toolbar button's default action.
 */
function paste_text(button)
{
    var message = document.getElementById('message');

    if (!message || message.readOnly || message.disabled) {
        return false;
    }

    var request = begin_clipboard_paste(message, button || null);
    var warn = function () {
        if (clipboard_paste_request === request) {
            close_clipboard_paste();

            show_clipboard_warning();
        }
    };
    var pastePlain = function () {
        if (clipboard_paste_request !== request) {
            return;
        }

        if (read_clipboard_text(function (text) {
            insert_clipboard_paste(request, { plain: text }, false);
        }, warn)) {
            return;
        }

        try {
            message.focus();

            if (typeof document.execCommand === 'function' && document.execCommand('paste')) {
                if (clipboard_paste_request === request) {
                    close_clipboard_paste();
                }

                return;
            }
        } catch (error) {
            // A browser may reject the legacy paste command as well.
        }

        warn();
    };
    var clipboard = navigator.clipboard;

    if (clipboard && typeof clipboard.read === 'function') {
        read_clipboard_formats(clipboard).then(function (formats) {
            offer_clipboard_paste(request, formats);
        }, pastePlain);
    } else {
        pastePlain();
    }

    return false;
} // paste_text

document.addEventListener('paste', function (event) {
    var message = document.getElementById('message');
    var clipboard = event.clipboardData;

    if (event.target !== message || !clipboard || event.defaultPrevented || message.readOnly || message.disabled) {
        return;
    }

    var formats = {};

    for (var type of clipboard.types) {
        var format = clipboard_text_format(type);

        if (format && !formats[format]) {
            formats[format] = clipboard.getData(type);
        }
    }

    // Leave plain-text paste to the browser, including its selection and undo behavior.
    if (!formats.markdown && !formats.html) {
        close_clipboard_paste();

        return;
    }

    event.preventDefault();

    offer_clipboard_paste(begin_clipboard_paste(message), formats);
});

document.addEventListener('pointerdown', function (event) {
    var dialog = document.getElementById('clipboard_paste_dialog');

    if (clipboard_paste_request && (!dialog || !dialog.contains(event.target))) {
        close_clipboard_paste();
    }
});

document.addEventListener('input', function (event) {
    if (clipboard_paste_request && event.target === clipboard_paste_request.message) {
        close_clipboard_paste();
    }
});

document.addEventListener('keydown', function (event) {
    var dialog = document.getElementById('clipboard_paste_dialog');

    if (event.key === 'Escape' && clipboard_paste_request && dialog && !dialog.hidden) {
        var message = clipboard_paste_request.message;

        event.preventDefault();

        close_clipboard_paste();

        message.focus();
    }
});

/**
 * Inserts a pair of tags with clipboard text when the editor option is enabled.
 *
 * @param {HTMLTextAreaElement} message
 * The message field in which the tags will be inserted.
 *
 * @param {string} codes
 * The opening tag, including any attributes supplied by the toolbar.
 *
 * @param {string} codee
 * The closing tag.
 *
 * @param {number} [poff]
 * The original caret offset for insertion without clipboard text.
 *
 * @returns {boolean}
 * Returns true when clipboard insertion is enabled and the tag insertion is handled here.
 */
function insert_tag_from_clipboard(message, codes, codee, poff)
{
    var checkbox = document.getElementById('take_from_clipboard');

    if (!checkbox || !checkbox.checked) {
        return false;
    }

    var value = message.value;
    var selectionStart = message.selectionStart;
    var selectionEnd = message.selectionEnd;
    var insertText = function (text) {
        if (document.getElementById('message') !== message) {
            return;
        }

        // A pending clipboard prompt can move focus or let the user edit the message.
        if (message.value === value && typeof selectionStart === 'number') {
            message.setSelectionRange(selectionStart, selectionEnd);
        }

        insert_tag(codes, codee, poff, text.replace(/\r\n?/g, '\n'));
    };
    var insertWithoutClipboard = function () {
        insertText('');

        show_clipboard_warning(function () {
            if (document.getElementById('message') === message) {
                message.focus();
            }
        });
    };

    if (!read_clipboard_text(insertText, insertWithoutClipboard, codee.toLowerCase() === '[/markdown]')) {
        insertWithoutClipboard();
    }

    return true;
} // insert_tag_from_clipboard

