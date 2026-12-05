# -*- coding: utf-8 -*-
# =====================================================================
#  demo.rpy — обучающий файл-демонстрация возможностей Ren'Py 7.4+
# ---------------------------------------------------------------------
#  Это не «игра», а конспект: каждый блок подписан комментарием и
#  показывает одну базовую возможность движка. Сюжет нарочно абсурдный
#  и линейный: косметические выборы не меняют исход.
#
#  Запуск: положить файл в game/ проекта Ren'Py и запустить renpy .
# =====================================================================


# ---------------------------------------------------------------------
#  1. init python: обычные переменные и функции Python.
#     Выполняется один раз при старте, до экрана главного меню.
# ---------------------------------------------------------------------
init python:
    DEMO_TITLE = "Чайник на орбите"

    def demo_plural(n, one, few, many):
        """Склонение существительного по числу (1 чайник, 2 чайника, 5 чайников)."""
        if n % 10 == 1 and n % 100 != 11:
            return one
        if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
            return few
        return many


# ---------------------------------------------------------------------
#  2. default: значения, которые попадают в сохранения и сбрасываются
#     при новой игре (в отличие от define, который живёт в init).
# ---------------------------------------------------------------------
default demo_tea = 0
default demo_teapots = []
default demo_mood = "спокойный"
default demo_summary = "чайник"
default demo_whistles = 0


# ---------------------------------------------------------------------
#  3. define: персонажи. Показаны разные стили:
#     без имени, с именем, с цветом, с кавычками вокруг реплики,
#     а также отдельный персонаж для NVL-режима.
# ---------------------------------------------------------------------
define narrator_custom = Character(None)                       # реплика без имени
define me = Character("Рассказчик", color="#c9a7ff")           # имя + цвет
define teapot = Character("Чайник", color="#ffd166")
define ship = Character("Бортовой компьютер", color="#8fd6ff",
                        what_prefix="«", what_suffix="»")      # текст в кавычках
define nv = Character(None, kind=nvl)                          # NVL-персонаж


# ---------------------------------------------------------------------
#  4. image: временные фоны и спрайты-заглушки из однотонных Solid().
#     Так демо не требует внешних файлов: вместо картинок — цветные
#     прямоугольники. У спрайтов есть атрибуты: эмоция, одежда, дистанция.
# ---------------------------------------------------------------------
image bg attic = Solid("#1b2233", xysize=(1280, 720))
image bg orbit = Solid("#0b1024", xysize=(1280, 720))
image bg galley = Solid("#22182a", xysize=(1280, 720))

# герой: обычная одежда
image hero normal = Solid("#4a6fa5", xysize=(340, 700))
image hero happy = Solid("#5f9e6e", xysize=(340, 700))
image hero surprised = Solid("#c98a4b", xysize=(340, 700))

# герой: плащ (атрибут одежды)
image hero coat normal = Solid("#2f4a6b", xysize=(340, 700))
image hero coat happy = Solid("#3f6b4a", xysize=(340, 700))
image hero coat surprised = Solid("#8a5f33", xysize=(340, 700))

# герой: дистанция close / far (атрибут дистанции)
image hero close normal = Solid("#4a6fa5", xysize=(520, 860))
image hero close happy = Solid("#5f9e6e", xysize=(520, 860))
image hero close coat happy = Solid("#3f6b4a", xysize=(520, 860))
image hero far normal = Solid("#4a6fa5", xysize=(220, 520))
image hero far happy = Solid("#5f9e6e", xysize=(220, 520))

# второй спрайт — чайник
image teapot normal = Solid("#b08d28", xysize=(180, 180))
image teapot happy = Solid("#e0bf3a", xysize=(180, 180))


# ---------------------------------------------------------------------
#  5. transform / ATL: простая анимация (прозрачность + сдвиг).
#     ATL — это язык анимации Ren'Py; repeat зацикливает блок.
# ---------------------------------------------------------------------
transform pulse:
    alpha 1.0
    linear 0.6 alpha 0.55
    linear 0.6 alpha 1.0
    repeat

transform slide_in:
    xoffset -220
    alpha 0.0
    ease 0.6 xoffset 0 alpha 1.0


# ---------------------------------------------------------------------
#  6. screen: простая UI-панель с кнопкой. Return() закрывает экран,
#     вызванный через call screen.
# ---------------------------------------------------------------------
screen demo_hint():
    zorder 100
    vbox:
        align (0.98, 0.03)
        spacing 8
        frame:
            background Solid("#000000")
            padding (16, 12)
            text "Экран Ren'Py: так делают HUD и подсказки." size 22 color "#ffffff"
        textbutton "Скрыть подсказку" action Return()


# =====================================================================
#  Точка входа проекта: демо или задание story.
# =====================================================================
label start:
    scene bg attic
    menu:
        "Что открыть?"
        "Демонстрацию возможностей Ren'Py":
            jump demo_start
        "Задание «История по ТЗ»":
            jump story_start


# =====================================================================
#  ОСНОВНАЯ ДЕМОНСТРАЦИЯ
# =====================================================================
label demo_start:
    $ demo_counter = 0

    # scene + with fade: смена фона с переходом «затемнение».
    scene bg attic with fade

    # play music + fadein: фоновая музыка. Файл лежит в game/audio/.
    play music "audio/demo_theme.wav" fadein 1.0

    # show + at left + with dissolve: спрайт слева, плавное появление.
    show hero normal at left with dissolve

    narrator_custom "Итак, начнём. Эта реплика сказана персонажем без имени."

    # show со сменой эмоции: тот же тег hero, новый атрибут happy.
    show hero happy at left with dissolve
    me "Сейчас я доволен: у меня в руках [DEMO_TITLE]."

    # pause: пауза без реплики.
    pause 0.5

    # Текстовые теги: {b}, {i}, {size}, {color}, {w=0.5} и интерполяция [ ].
    me "Это {b}жирный{/b}, это {i}курсив{/i}, это {size=36}крупный{/size} текст, а это {color=#ffd166}цветной{/color}."
    me "Пауза{w=0.5} — и продолжаем. Значение переменной: [demo_tea]. Квадратные скобки подставляют текст."

    # window hide / show: скрыть и вернуть окно диалога.
    window hide
    pause 0.4
    window show
    me "Окно диалога на секунду исчезало — это window hide и window show."

    # at с встроенной трансформацией + своя ATL-анимация pulse.
    show hero happy at center, pulse
    me "Спрайт стоит в центре и мягко пульсирует: at center, pulse (ATL)."

    # Второй персонаж с другим стилем и спрайт справа.
    show teapot normal at right with move
    teapot "Я чайник. Меня зовут так же, как предмет, и это удобно."
    ship "Внимание: на борту обнаружен чайник. Это уже проблема."

    # hide: убрать спрайт с экрана.
    hide teapot with dissolve
    me "Чайник исчез — hide teapot with dissolve."

    # nvl: реплики в отдельном «книжном» режиме, потом очистка.
    nvl clear
    nv "NVL-режим показывает длинный текст в отдельном окне."
    nv "Он удобен для дневников, писем и вступлений."
    nvl clear
    me "И вернулись в обычный ADV-диалог."

    # $ — однострочный Python.
    $ demo_tea = 1
    $ demo_teapots = ["круглый", "пузатый", "свистящий"]

    # python: блок с присваиванием, условием if/else и циклом.
    python:
        demo_counter = 0
        demo_whistles = 0
        for name in demo_teapots:
            if name == "свистящий":
                demo_whistles += 1
            else:
                demo_counter += 1
        demo_summary = demo_plural(demo_counter, "чайник", "чайника", "чайников")
        demo_mood = "воодушевлённый"

    me "В списке было 3 предмета, но свистящий мы не считаем: осталось [demo_counter] [demo_summary], свистящих: [demo_whistles]."
    me "Настроение героя сейчас: [demo_mood]."

    # jump: безусловный переход к метке меню.
    jump menu_demo


# ---------------------------------------------------------------------
#  menu: минимум 3 варианта, каждая ветка сходится к demo_common.
# ---------------------------------------------------------------------
label menu_demo:
    menu:
        "Чем заняться на орбите?"

        "Налить чай":
            $ demo_mood = "уютный"
            me "Наливаю чай. На орбите он почему-то наливается вверх."
            jump demo_common

        "Показать чайнику звёзды":
            $ demo_mood = "мечтательный"
            show hero coat happy at left with dissolve
            me "Надеваю плащ и показываю чайнику звёзды. Плащ — это атрибут одежды."
            jump demo_common

        "Спросить, как чайник тут оказался":
            $ demo_mood = "задумчивый"
            teapot "Это долгая история. Начнём с того, что я умею свистеть в вакууме."
            jump demo_common


# ---------------------------------------------------------------------
#  Общая метка: сюда сходятся все ветки меню.
# ---------------------------------------------------------------------
label demo_common:
    # call: вызов подпрограммы-метки; она вернётся через return.
    call demo_teatime
    me "Подпрограмма вернула управление: это call и return."

    # Дистанция как атрибут: close (крупный план).
    scene bg galley with fade
    show hero close coat happy at center with dissolve
    me "Крупный план: атрибут close, плащ, довольное лицо."

    # hide сбрасывает запомненные атрибуты, чтобы не смешивать
    # close и far в одном кадре.
    hide hero with dissolve

    # far (дальний план).
    show hero far normal at left with dissolve
    me "А теперь дальний план: атрибут far. Камера будто отъехала."

    # Анимация появления своей ATL-трансформацией slide_in.
    show hero coat surprised at right, slide_in
    me "Спрайт выехал справа — это at slide_in."

    hide hero with dissolve
    hide teapot with dissolve

    # Смена фона и музыки: queue ставит трек в очередь после текущего.
    scene bg orbit with fade
    queue music "audio/demo_theme.wav"
    play sound "audio/demo_click.wav"

    ship "Музыка играет, звук щёлкнул, второй трек встал в очередь."

    # call screen: показать экран и дождаться Return() с кнопки.
    call screen demo_hint
    me "Экран закрылся по кнопке — это call screen и действие Return()."

    # stop music: остановить музыку с затуханием.
    stop music fadeout 1.0

    # jump к финальной метке.
    jump end


# ---------------------------------------------------------------------
#  Подпрограмма: вызывается через call и обязана вернуться через return.
# ---------------------------------------------------------------------
label demo_teatime:
    show teapot happy at right with dissolve
    teapot "Чай готов. Осталось понять, куда его наливать."
    pause 0.3
    hide teapot with dissolve
    return


# ---------------------------------------------------------------------
#  Финал: возврат в главное меню Ren'Py.
# ---------------------------------------------------------------------
label end:
    scene bg orbit with fade
    me "Демонстрация окончена. Каждая базовая конструкция Ren'Py показана."

    # window hide + пауза + автовозврат.
    window hide
    pause 0.5
    window show

    # return из метки, вызванной из главного меню, возвращает в меню.
    return
