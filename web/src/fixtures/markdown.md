---
icon: 🌿
tags: [하나, 둘]
summary: "[[속성 링크]] 가 든 값"
---

# 제목 하나 ^top

[TOC]

보통 글과 **굵게**, *기울임*, ~~취소~~, ==하이라이트==, `코드`, https://example.com/a?b=1 그리고 줄바꿈  
다음 줄. 위키링크 [[노트]], [[노트|별칭]], [[폴더/노트#제목 둘]], [[노트#^block]], [[없는 노트]], [[#제목 하나]].
마크다운 링크 [상대](노트.md), [앵커](노트.md#제목%20둘), [블록](노트.md#^block), [바깥](https://example.com), [깨짐](%E9.md), [안](#fn1).

%% 줄 안 주석 %% 주석 뒤의 글

%%
여러 줄
주석 [[숨은 링크]]
%%

## 제목 **둘** `코드` [[노트|링크]] $x^2$

Setext 제목
---

![[그림.png]] ![[그림.png|300]] ![대체](img/a.png) ![[첨부.pdf]] ![[없는.png]] ![바깥](https://example.com/x.png)

![[노트]]

![[노트#제목 둘]]

글 속의 ![[노트]] 끼워 넣기

- 목록
  - 겹친 것 ^item
- [ ] 할 일
- [x] 끝난 일 ^done
1. 번호
2. 둘

   안쪽 문단

> 인용문
> 두 줄

> [!note] 콜아웃 **제목**
> 본문 [[노트]]
> - [ ] 안의 할 일

> [!warning]+ 펴진 것
> 본문

> [!faq]-
> 접힌 것

> [!모름] 한글 종류

> [!custom]
> 모르는 종류

| 왼쪽 | 가운데 | 오른쪽 |
| :-- | :-: | --: |
| a | [[노트\|표 안]] | $1$ |
| `b` | c | d |

^table

```ts title=x
const a: number = 1 < 2 ? 1 : 0;
```

```모르는언어
<b>그대로</b>
```

```mermaid
flowchart LR
  A --> B
```

```widget
type: table
from: 폴더
```

```keyring-widget
{"widget":"dday","v":1,"state":{}}
```

    들여 쓴 코드

인라인 $a+b$ 와 금액 $5 and $6, 한 줄 $$\sum_i x_i$$ 수식.

$$
\int_0^1 x\,dx
$$

$$ e = mc^2 $$

각주[^1] 와 줄 안 각주^[안쪽 글], 또[^긴이름].

[^1]: 첫 각주 [[노트]]
[^긴이름]: 둘째 각주

    이어진 문단

<div class="x" style="color:red" onclick="a()">HTML <b>굵게</b> <script>a()</script></div>
<details><summary>접기</summary>안</details>
<img src="img/a.png" onerror="a()"> <kbd>⌘</kbd> <!-- HTML 주석 -->

***

참조 [링크][ref] 와 [ref].

[ref]: 노트.md "제목"

مرحبا [[노트]] עברית

```keyring-widget
{"닫히지": "않음"}
