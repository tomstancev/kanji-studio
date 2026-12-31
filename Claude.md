Build a Japanese kanji-learning web application with the following features:

### 1. Kanji learning
- Allow users to enter one or multiple kanji.
- Display each kanji’s main hiragana readings, and English meanings. Do not include romaji reading.
- Clearly distinguish On’yomi and Kun’yomi readings.
- Provide practical vocabulary and example sentences only Japanese no English, hiragana, romaji translation.
- For vocabulary and example sentences, display Japanese only. 
    Do not show hiragana, romaji, English translations, or explanations for these examples.

### 2. Themes
- Provide two themes: *White* and *Dark*.
- White must be the default theme when the application first opens.
- Allow users to switch between themes easily.
- Apply the selected theme consistently throughout the entire application.

### 3. Video generation
- Allow users to generate and export learning short videos for kanji.
- First, inspect the approximately 40 reference videos in the reference/Kanji_world_frames/* directory.
- Use them to understand the desired visual style, layout, animations, pacing, and video structure.
- Match their general style and quality.

- Add an option that allows users to choose whether to include Furigana and English translations in the generated video.
    Add two checkboxes: Furigana and English Translation.
    Both options should be enabled by default.
    Users can independently enable or disable each option.
    If an option is disabled, the corresponding content should not appear in the generated video.
This allows users to customize the video format according to their preferences.

- Export videos in 1080p MP4 format.
- Support both horizontal and vertical formats, preserving the reference aspect ratio.
- Include Japanese kanji pronunciation only. Do not add background music, sound effects, or narration.
- Provide a video preview before export.

### 4. Japanese accuracy
- Verify kanji readings, meanings, vocabulary, and sentences using https://jiyomi.app/en/ and other reliable Japanese-language sources.
- Prioritize correct and natural Japanese.

### 5. Technical requirements
- Choose an appropriate technology stack.
- Build a clean, maintainable, and responsive application.
- Support dynamically entered kanji rather than limiting the app to a predefined list.
- Test the application locally before considering deployment.
- Do not deploy publicly without my explicit permission.
- Provide clear setup instructions and tests.

### Main priorities
1. Japanese language accuracy.
2. Consistency with the reference videos.
3. High-quality video generation.
4. Simple, intuitive user experience.
5. Clean, maintainable code.
