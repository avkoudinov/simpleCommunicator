// clipboard_format.js
// ------------------------------------------------------------------
// Доработка формы ответа (textarea id="message"):
//  - набор radio-вариантов формата содержимого буфера обмена;
//  - при получении фокуса textarea#message проверяются доступные форматы
//    буфера и выключаются radio недоступных;
//  - по умолчанию выбирается «Текст», если в буфере нет изображения;
//  - если в буфере есть HTML и выбран формат HTML, вставка выполняется
//    как Markdown;
//  - если в буфере есть изображение и выбран формат «Изображение»,
//    вставка передаётся скрипту, висящему на div id="drag_drop_zone".
// ------------------------------------------------------------------
(function () {
  'use strict';

  var TEXT  = 'text';
  var HTML  = 'html';
  var IMAGE = 'image';

  // ---- Получение объектов интерфейса --------------------------------------

  function getFormatRadio(value) {
    return document.querySelector(
      'input[name="paste_format"][value="' + value + '"]'
    );
  }

  function getFormatRadios() {
    return document.querySelectorAll('input[name="paste_format"]');
  }

  function getSelectedFormat() {
    var checked = document.querySelector('input[name="paste_format"]:checked');
    return checked ? checked.value : TEXT;
  }

  // ---- Определение доступных форматов в буфере ----------------------------

  function hasImageInClipboard(clipboardData) {
    if (!clipboardData) return false;
    var types = clipboardData.types || [];
    for (var i = 0; i < types.length; i++) {
      if (String(types[i]).indexOf('image/') === 0) return true;
    }
    return false;
  }

  function hasHtmlInClipboard(clipboardData) {
    if (!clipboardData || !clipboardData.getData) return false;
    try {
      return clipboardData.getData('text/html') ? true : false;
    } catch (e) {
      return false;
    }
  }

  // Проверка форматов через Clipboard API (navigator.clipboard.read()).
  // Работает в защищённом контексте (https) и при наличии разрешений.
  async function detectClipboardFormats() {
    var formats = { text: false, html: false, image: false };

    if (!window.navigator.clipboard || !window.navigator.clipboard.read) {
      return formats;
    }

    try {
      var items = await window.navigator.clipboard.read();
      for (var i = 0; i < items.length; i++) {
        var types = items[i].types || [];
        for (var j = 0; j < types.length; j++) {
          var t = String(types[j]);
          if (t === 'text/plain') {
            formats.text = true;
          } else if (t === 'text/html') {
            formats.html = true;
          } else if (t.indexOf('image/') === 0) {
            formats.image = true;
          }
        }
      }
    } catch (e) {
      // Нет разрешения / недоступно — флаги остаются false,
      // в этом случае ни один radio не выключается.
    }

    return formats;
  }

  // ---- Обновление radio по доступным форматам -----------------------------

  function applyFormatsToRadios(formats) {
    var radios = getFormatRadios();
    for (var i = 0; i < radios.length; i++) {
      radios[i].disabled = !formats[radios[i].value];
    }
  }

  function setDefaultFormat(formats) {
    var preferred = TEXT;

    // По умолчанию «Текст», если в буфере нет изображения.
    // Если в буфере есть HTML, по умолчанию вставка идёт как Markdown.
    if (formats.image) {
      preferred = IMAGE;
    } else if (formats.html) {
      preferred = HTML;
    }

    var radio = getFormatRadio(preferred);
    if (radio && !radio.disabled) {
      radio.checked = true;
    }
  }

  async function onMessageFocus() {
    var formats = await detectClipboardFormats();
    var anyKnown = formats.text || formats.html || formats.image;

    if (anyKnown) {
      applyFormatsToRadios(formats);
      setDefaultFormat(formats);
    }
    // Если формат определить не удалось — radio остаются как в разметке
    // (все доступны, по умолчанию выбран текст).
  }

  // ---- Вставка -------------------------------------------------------------

  function insertTextAtCursor(element, text) {
    var start = element.selectionStart;
    var end = element.selectionEnd;
    var before = element.value.substring(0, start);
    var after = element.value.substring(end);

    element.value = before + text + after;

    var cursorPos = start + text.length;
    element.setSelectionRange(cursorPos, cursorPos);
    element.focus();
  }

  // Конвертация HTML в Markdown.
  function htmlToMarkdown(html) {
    var parser = new DOMParser();
    var doc = parser.parseFromString(html, 'text/html');

    function parseNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return '';
      }

      var innerText = '';
      for (var i = 0; i < node.childNodes.length; i++) {
        innerText += parseNode(node.childNodes[i]);
      }

      var tag = (node.tagName || '').toLowerCase();

      switch (tag) {
        case 'b':
        case 'strong':
          return '**' + innerText + '**';
        case 'i':
        case 'em':
          return '*' + innerText + '*';
        case 'u':
          return '__' + innerText + '__';
        case 'a': {
          var href = node.getAttribute('href') || '#';
          return '[' + innerText + '](' + href + ')';
        }
        case 'br':
          return '\n';
        case 'p':
        case 'div':
          return '\n' + innerText + '\n';
        case 'h1':
          return '\n# ' + innerText + '\n';
        case 'h2':
          return '\n## ' + innerText + '\n';
        case 'h3':
          return '\n### ' + innerText + '\n';
        case 'li':
          return '\n- ' + innerText;
        case 'ul':
        case 'ol':
          return '\n' + innerText + '\n';
        case 'code':
          return '`' + innerText + '`';
        case 'pre':
          return '\n```\n' + innerText + '\n```\n';
        default:
          return innerText;
      }
    }

    return parseNode(doc.body).replace(/\n{3,}/g, '\n\n').trim();
  }


  // Передача изображения скрипту, висящему на div id="drag_drop_zone".
  // Моделируем событие paste на drag_drop_zone с изображениями из буфера,
  // чтобы сработал уже существующий обработчик этого div.
  function dispatchImageToDragDropZone(clipboardData) {
    var dragDropZone = document.getElementById('drag_drop_zone');
    if (!dragDropZone || !clipboardData) return false;

    var files = [];
    var items = clipboardData.items;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var type = item.type || '';
      if (String(type).indexOf('image/') !== 0) continue;

      var file = null;
      if (item.getAsFile) {
        file = item.getAsFile();
      } else if (item.file) {
        file = item.file;
      }
      if (file) files.push(file);
    }

    if (files.length === 0) return false;

    // Собираем DataTransfer с файлами и отправляем событие paste в drag_drop_zone.
    var dataTransfer = new DataTransfer();
    for (var j = 0; j < files.length; j++) {
      dataTransfer.items.add(files[j]);
    }

    var pasteEvent;
    try {
      pasteEvent = new ClipboardEvent('paste', {
        clipboardData: dataTransfer,
        bubbles: true,
        cancelable: true
      });
    } catch (e) {
      pasteEvent = null;
    }

    if (!pasteEvent ||
        !pasteEvent.clipboardData ||
        pasteEvent.clipboardData.items.length === 0) {
      // Не удалось смоделировать событие — вызываем логику загрузки напрямую.
      for (var k = 0; k < files.length; k++) {
        add_attachment_to_buffer({
          file_name: files[k].name || 'pasted_image',
          file: files[k]
        });
      }
      return true;
    }

    dragDropZone.dispatchEvent(pasteEvent);
    return true;
  }

  // Обработка вставки в textarea#message с учётом выбранного формата.
  function handleMessagePaste(event) {
    var clipboardData = event.clipboardData || window.clipboardData;

    if (getSelectedFormat() === IMAGE) {
      if (hasImageInClipboard(clipboardData)) {
        event.preventDefault();
        dispatchImageToDragDropZone(clipboardData);
      } else {
        // В буфере нет изображения — вставляем как обычный текст.
        event.preventDefault();
        insertTextAtCursor(
          event.target,
          clipboardData ? clipboardData.getData('text/plain') : ''
        );
      }
      return;
    }

    if (getSelectedFormat() === HTML) {
      if (hasHtmlInClipboard(clipboardData)) {
        event.preventDefault();
        insertTextAtCursor(
          event.target,
          htmlToMarkdown(clipboardData.getData('text/html'))
        );
      } else {
        // HTML в буфере нет — вставляем как обычный текст.
        event.preventDefault();
        insertTextAtCursor(
          event.target,
          clipboardData ? clipboardData.getData('text/plain') : ''
        );
      }
      return;
    }

    // Формат TEXT — всегда вставка обычного текста.
    event.preventDefault();
    insertTextAtCursor(
      event.target,
      clipboardData ? clipboardData.getData('text/plain') : ''
    );
  }


  // ---- Инициализация -------------------------------------------------------

  if (!window.Forum || !Forum.addXEvent) return;

  Forum.addXEvent(window, 'DOMContentLoaded', function () {
    // Делегирование событий: реагируем на textarea#message,
    // даже если форма создаётся/перемещается динамически.
    document.addEventListener('focus', function (ev) {
      if (ev.target && ev.target.id === 'message') {
        onMessageFocus();
      }
    }, true);

    document.addEventListener('paste', function (ev) {
      if (ev.target && ev.target.id === 'message') {
        handleMessagePaste(ev);
      }
    }, false);
  });
})();

