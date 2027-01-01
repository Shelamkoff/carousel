# Carousel: точки

```js
import { createDots } from '@shelamkoff/carousel'
const plugin = createDots({ clickable: true })
```

Вызов `createDots({ pageLabel: 'Страница' })` задаёт кнопкам имена вида `Страница 2`. По умолчанию используется `Go to page`. Кнопка получает имя до возврата фокуса, в том числе при изменении ширины.

Строит pagination по `slidesPerView` и `slidesPerScroll`, отмечает активную страницу `aria-current="page"` и перестраивается при responsive changes. `clickable: false` создаёт нефокусируемые indicators.
